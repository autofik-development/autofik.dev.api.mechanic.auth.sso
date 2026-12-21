import { AppDataSource, getMinioClient } from '../config';
import {
  DeletedMechanic,
  Mechanic,
  MechanicKyc,
  MechanicProfile,
  MechanicVerifyToken,
} from '../entities';
import { AuthError, ErrorCodeUtiles, formatLocalTimestamp } from '../utils';
import { MechanicAuthentikServiceUtiles } from './mechanicAuthentikService';

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_MIN_AGE_MINUTES = 30 * 24 * 60;

// 30 days. ACCOUNT_DELETE_MIN_AGE_MINUTES can only shorten it, for testing; a
// blank or unusable value keeps the default.
function minAccountAgeMs(): number {
  const raw = process.env.ACCOUNT_DELETE_MIN_AGE_MINUTES?.trim();
  const minutes = raw ? Number(raw) : DEFAULT_MIN_AGE_MINUTES;
  const usable = minutes >= 0 && minutes < DEFAULT_MIN_AGE_MINUTES;
  return (usable ? minutes : DEFAULT_MIN_AGE_MINUTES) * 60 * 1000;
}

function deletionDate(createdAt: Date): Date {
  return new Date(createdAt.getTime() + minAccountAgeMs());
}

export class MechanicAccountService {
  private authentikService = new MechanicAuthentikServiceUtiles();

  getAccountAge(mechanic: Mechanic) {
    const { createdAt } = mechanic;
    const canDeleteAt = deletionDate(createdAt);
    const now = Date.now();
    const ageMs = Math.max(0, now - createdAt.getTime());
    const remainingMs = Math.max(0, canDeleteAt.getTime() - now);

    // Round the wait up so zero means deletion is already allowed.
    return {
      accountAgeDays: Math.floor(ageMs / DAY_MS),
      remainingDay: Math.ceil(remainingMs / DAY_MS),
      createAt: formatLocalTimestamp(createdAt),
      canDeleteAt: formatLocalTimestamp(canDeleteAt),
    };
  }

  // Permanently deletes a mechanic: audit record and database rows as one unit,
  // then their Authentik tokens and sessions, then their uploaded files.
  async deleteAccount(mechanicId: string, reason: string): Promise<void> {
    const removed = await AppDataSource.transaction(async (manager) => {
      // Row lock so a concurrent request waits, then finds nothing to delete.
      const mechanic = await manager.findOne(Mechanic, {
        where: { id: mechanicId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!mechanic) {
        const { code, statusCode, message } = ErrorCodeUtiles.MECHANIC_NOT_FOUND;
        throw new AuthError(code, statusCode, message);
      }
      this.assertOldEnough(mechanic.createdAt);

      // Read before the delete below cascades these rows away.
      const profiles = await manager.find(MechanicProfile, { where: { mechanicId } });
      const documents = await manager.find(MechanicKyc, { where: { mechanicId } });
      const sessions = await manager.find(MechanicVerifyToken, { where: { mechanicId } });

      await manager.insert(DeletedMechanic, {
        mechanicUuid: mechanic.id,
        MechanicId: mechanic.mechanicId,
        authentikUserId: mechanic.authentikUserId,
        phoneNumber: mechanic.phoneNumber,
        fullName: profiles[0]?.fullName,
        reason,
        accountCreatedAt: mechanic.createdAt,
      });
      // Every mechanic-owned table has ON DELETE CASCADE, sessions included.
      await manager.delete(Mechanic, { id: mechanic.id });

      const fileUrls = [
        ...profiles.map((p) => p.profileImage),
        ...documents.flatMap((d) => [d.selfiePath, d.workVideoPath, d.nationalIdPath]),
      ].filter((url): url is string => !!url);

      return { authentikUserId: mechanic.authentikUserId, sessions, fileUrls };
    });

    // Both are best effort: the account is already gone and the API rejects its
    // tokens, so a failure here is logged instead of failing the request.
    await this.endAuthentikAccess(mechanicId, removed.authentikUserId, removed.sessions);
    await this.deleteFiles(mechanicId, removed.fileUrls);
  }

  private assertOldEnough(createdAt: Date): void {
    const deletableAt = deletionDate(createdAt);
    if (Date.now() >= deletableAt.getTime()) return;

    const canDeleteAt = formatLocalTimestamp(deletableAt);
    const { code, statusCode, message } = ErrorCodeUtiles.ACCOUNT_TOO_NEW;
    const detail = `${message}. You can delete it on or after ${canDeleteAt}`;
    throw new AuthError(code, statusCode, detail, { canDeleteAt });
  }

  // Signs the mechanic app out of Authentik. The Authentik user is kept because
  // the same phone number may also be a customer there, so everything here is
  // limited to this application's tokens and the sessions its logins created.
  private async endAuthentikAccess(
    mechanicId: string,
    authentikUserId: string | undefined,
    sessions: MechanicVerifyToken[],
  ): Promise<void> {
    const results = await Promise.allSettled([
      authentikUserId
        ? this.authentikService.purgeMechanicAppTokens(authentikUserId)
        : Promise.resolve(),
      // No username or user id here: endSession would then end every session
      // the user has, the customer app's included.
      ...sessions.map((session) =>
        this.authentikService.endSession({
          refreshToken: session.refreshToken ?? undefined,
          sessionUuid: session.authentikSessionUuid ?? undefined,
        }),
      ),
    ]);

    for (const result of results) {
      if (result.status === 'rejected') {
        console.error(
          `[MechanicAccountService] Authentik cleanup failed for deleted mechanic ${mechanicId}:`,
          result.reason instanceof Error ? result.reason.message : result.reason,
        );
      }
    }
  }

  // Anything storage refuses to delete is logged for manual cleanup.
  private async deleteFiles(mechanicId: string, fileUrls: string[]): Promise<void> {
    try {
      const failed = await getMinioClient().deleteMechanicFiles(mechanicId, fileUrls);
      if (failed.length > 0) {
        console.error(
          `[MechanicAccountService] Files left in storage for deleted mechanic ${mechanicId}:`,
          failed,
        );
      }
    } catch (err) {
      console.error(
        `[MechanicAccountService] File cleanup failed for deleted mechanic ${mechanicId}:`,
        err instanceof Error ? err.message : err,
      );
    }
  }
}
