import express from 'express';
import { MechanicVerifyBillingController } from '../controller/mechanicVerifyBillingController';
import { requireAuthForVerifyToken, requireServiceCode } from '../middleware/mechanicMiddleware';

const router = express.Router();
const billingController = new MechanicVerifyBillingController();

router.get(
  '/verify-billing/token',
  requireAuthForVerifyToken,
  requireServiceCode,
  billingController.verifyToken,
);
router.get(
  '/verify-billing/profile',
  requireAuthForVerifyToken,
  requireServiceCode,
  billingController.profile,
);

export default router;
