import { z } from 'zod';

export {
  WALLET_SEGMENT_RE,
  sanitizeSymbol,
  sanitizeUntrustedLabel,
  sanitizeWebText,
} from '@/lib/sanitize';

export const WalletParamSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .optional()
  .describe('Public EVM address or ENS name; omit to use the currently inspected page wallet.');

export const ChainParamSchema = z
  .string()
  .trim()
  .min(1)
  .max(24)
  .optional();
