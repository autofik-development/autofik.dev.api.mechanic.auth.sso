import express from 'express';
import {
  MechanicLoginController,
  MechanicProfileController,
  MechanicInfoController,
  MechanicSkillServiceController,
  MechanicVerifyDocumentController,
  MechanicLocationController,
  MechanicAccountController,
  MechanicRateController,
} from '../controller';
import {
  requireAuth,
  requireAuthForSetup,
  requireMicroserviceAdminToken,
  requireServiceCode,
} from '../middleware/mechanicMiddleware';
import {
  serveCachedVerify,
  invalidateVerifyCacheOnWrite,
  clearVerifyCacheAfter,
} from '../middleware/verifyCacheMiddleware';
import {
  profileImageUpload,
  handleUploadError,
  verifyDocumentUpload,
  handleVerifyDocumentUploadError,
  validateVerifyDocumentSizes,
} from '../utils/uploadMiddleware';

const router = express.Router();
const controller = new MechanicLoginController();
const profileController = new MechanicProfileController();
const infoController = new MechanicInfoController();
const skillServiceController = new MechanicSkillServiceController();
const verifyDocumentController = new MechanicVerifyDocumentController();
const locationController = new MechanicLocationController();
const accountController = new MechanicAccountController();
const rateController = new MechanicRateController();

// Keeps the cached verify responses on this pod in step with writes.
router.use(invalidateVerifyCacheOnWrite);

router.get('/auth/start', controller.authStart);
router.get('/auth/callback', controller.authCallback);
router.post('/otp/request', controller.requestTelegramOtp);
router.post('/otp/verify', controller.verifyTelegramOtp);
router.post('/otp/sms/request', controller.requestSmsOtp);
router.post('/otp/sms/verify', controller.verifySmsOtp);
router.post('/otp/resend', controller.resendOtp);
router.post('/token/refresh', requireAuth, controller.refreshSession);
router.post('/logout', requireAuth, controller.logout);
router.post('/logout/all', requireAuth, controller.logoutAll);
router.post('/auth/logout', clearVerifyCacheAfter, controller.backchannelLogout);
router.get('/account/age', requireAuth, accountController.getAccountAge);
router.post('/account/delete', requireAuth, accountController.deleteAccount);

router.get(
  '/verify-profile',
  serveCachedVerify('verify-profile'),
  requireAuthForSetup,
  requireServiceCode,
  profileController.getProfile,
);
router.get('/info', serveCachedVerify('info'), requireAuthForSetup, infoController.info);
router.post('/:customerId/rate', requireMicroserviceAdminToken, rateController.rateMechanic);

router.get('/all', requireMicroserviceAdminToken, profileController.listMechanics);
router.get(
  '/:mechanicId/verify-document',
  requireMicroserviceAdminToken,
  verifyDocumentController.getVerifyDocument,
);
router.put(
  '/profile',
  requireAuthForSetup,
  profileImageUpload.single('image'),
  handleUploadError,
  profileController.updateProfile,
);
router.put(
  '/profile/image',
  requireAuthForSetup,
  profileImageUpload.single('image'),
  handleUploadError,
  profileController.updateProfileImage,
);

router.put('/update-status', requireAuth, profileController.updateOnlineStatus);

router.put('/skill-service', requireAuthForSetup, skillServiceController.updateSkillService);

router.put('/location', requireAuthForSetup, locationController.updateLocation);

router.put(
  '/verify-document',
  requireAuthForSetup,
  verifyDocumentUpload.fields([
    { name: 'selfie', maxCount: 1 },
    { name: 'work-video', maxCount: 1 },
    { name: 'national-id', maxCount: 1 },
  ]),
  handleVerifyDocumentUploadError,
  validateVerifyDocumentSizes,
  verifyDocumentController.updateVerifyDocument,
);

router.put(
  '/verify-document/status',
  requireMicroserviceAdminToken,
  verifyDocumentController.updateVerifyDocumentStatus,
);

export default router;
