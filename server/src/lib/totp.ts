import * as OTPAuth from 'otpauth';
import QRCode from 'qrcode';

export interface TotpSetupPayload {
  secret: string;
  otpauthUri: string;
  qrCodeDataUrl: string;
}

export async function createTotpSetup(
  accountLabel: string,
  issuer = 'StatusDeck',
): Promise<TotpSetupPayload> {
  const secret = new OTPAuth.Secret({ size: 20 });
  const totp = new OTPAuth.TOTP({
    issuer,
    label: accountLabel,
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret,
  });

  const otpauthUri = totp.toString();
  const qrCodeDataUrl = await QRCode.toDataURL(otpauthUri, {
    width: 220,
    margin: 1,
    color: {
      dark: '#111113',
      light: '#ffffff',
    },
  });

  return {
    secret: secret.base32,
    otpauthUri,
    qrCodeDataUrl,
  };
}

export function verifyTotpCode(secretBase32: string, rawCode: string): boolean {
  const cleaned = rawCode.replace(/\s+/g, '').trim();
  if (!/^\d{6}$/.test(cleaned)) {
    return false;
  }

  try {
    const totp = new OTPAuth.TOTP({
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(secretBase32),
    });
    const delta = totp.validate({ token: cleaned, window: 1 });
    return delta !== null;
  } catch {
    return false;
  }
}
