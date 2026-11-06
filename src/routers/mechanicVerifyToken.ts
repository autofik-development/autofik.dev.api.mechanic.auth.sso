import express from 'express';
import { MechanicVerifyBillingController } from '../controller/mechanicVerifyBillingController';
import { MechanicVerifyTokenController } from '../controller/mechanicVerifyTokenController';
import { requireAuthForVerifyToken } from '../middleware/mechanicMiddleware';

const router = express.Router();
const controller = new MechanicVerifyTokenController();
const billingController = new MechanicVerifyBillingController();

router.get('/verify-token', requireAuthForVerifyToken, controller.list);
router.get('/verify-billing/token', requireAuthForVerifyToken, billingController.verifyToken);
router.get('/verify-billing/profile', requireAuthForVerifyToken, billingController.profile);

export default router;
