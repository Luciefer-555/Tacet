import QRCode from 'qrcode';

const SHARE_PATH = /^\/challenge\/[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/;

export function buildChallengeShareUrl(origin: string, path: string): string {
  if (!SHARE_PATH.test(path)) throw new Error('Invalid challenge share path.');
  const base = new URL(origin);
  if (base.protocol !== 'http:' && base.protocol !== 'https:') throw new Error('Invalid challenge share origin.');
  return new URL(path, base).toString();
}

type ShareQrEncoder = (
  payload: string,
  options: { width: number; margin: number; errorCorrectionLevel: 'M' },
) => Promise<string>;

export async function generateChallengeShareQr(
  origin: string,
  path: string,
  encode: ShareQrEncoder = (payload, options) => QRCode.toDataURL(payload, options),
): Promise<{ shareUrl: string; dataUrl: string }> {
  const shareUrl = buildChallengeShareUrl(origin, path);
  const dataUrl = await encode(shareUrl, { width: 180, margin: 1, errorCorrectionLevel: 'M' });
  return { shareUrl, dataUrl };
}
