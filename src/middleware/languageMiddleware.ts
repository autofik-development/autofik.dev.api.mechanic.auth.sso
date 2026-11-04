import { NextFunction, Request, Response } from 'express';
import { Language } from '../enum';

const SUPPORTED_LANGUAGES: Record<string, Language> = {
  en: Language.EN,
  km: Language.KM,
};

declare global {
  namespace Express {
    interface Locals {
      lang: Language;
    }
  }
}

// Mobile clients send their selected app language via `x-lang` (e.g. `x-lang: km`).
// Unrecognized or missing values fall back to English so response shape never breaks.
export function languageMiddleware(req: Request, res: Response, next: NextFunction): void {
  const header = req.headers['x-lang'];
  const raw = (Array.isArray(header) ? header[0] : header)?.toLowerCase().trim();
  res.locals.lang = (raw && SUPPORTED_LANGUAGES[raw]) || Language.EN;
  next();
}
