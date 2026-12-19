import express from 'express';
import { MechanicVerifyBillingController } from '../controller/mechanicVerifyBillingController';
import { requireAuthForVerifyToken, requireServiceCode } from '../middleware/mechanicMiddleware';
import { serveCachedVerify } from '../middleware/verifyCacheMiddleware';

const router = express.Router();
const billingController = new MechanicVerifyBillingController();

router.get(
  '/verify-billing/token',
  serveCachedVerify('verify-billing-token'),
  requireAuthForVerifyToken,
  requireServiceCode,
  billingController.verifyToken,
);
router.get(
  '/verify-billing/profile',
  serveCachedVerify('verify-billing-profile'),
  requireAuthForVerifyToken,
  requireServiceCode,
  billingController.profile,
);

export default router;
