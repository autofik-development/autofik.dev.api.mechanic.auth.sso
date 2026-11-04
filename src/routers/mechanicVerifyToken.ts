import express from 'express';
import { MechanicVerifyTokenController } from '../controller/mechanicVerifyTokenController';
import { requireAuthForVerifyToken } from '../middleware/mechanicMiddleware';

const router = express.Router();
const controller = new MechanicVerifyTokenController();

router.get('/verify-token', requireAuthForVerifyToken, controller.list);

export default router;
