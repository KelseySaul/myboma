/**
 * Outbound SMS through Africa's Talking. Optional: without AT_USERNAME / AT_API_KEY every
 * call is a no-op, so email, push and in-app notifications keep working on their own.
 *
 *   AT_USERNAME   Africa's Talking app username ("sandbox" for the sandbox)
 *   AT_API_KEY    API key for that app
 *   AT_SENDER_ID  Optional approved alphanumeric sender ID (e.g. "MYBOMA")
 */

export const isSmsConfigured = () => Boolean(process.env.AT_USERNAME?.trim() && process.env.AT_API_KEY?.trim());

/** Kenyan mobile numbers in E.164 (+2547XXXXXXXX / +2541XXXXXXXX), or null. */
export const normalizeKenyanMobile = (phone: string | null | undefined) => {
  const digits = String(phone ?? '').replace(/[^\d]/g, '');
  const match = /^(?:254|0)?([17]\d{8})$/.exec(digits);
  return match ? `+254${match[1]}` : null;
};

/** One SMS segment is 160 GSM characters; keep messages to two segments at most. */
const MAX_SMS_LENGTH = 306;

export const sendSms = async (to: string | null | undefined, message: string) => {
  if (!isSmsConfigured()) return {sent: false as const, reason: 'not_configured' as const};
  const recipient = normalizeKenyanMobile(to);
  if (!recipient) return {sent: false as const, reason: 'invalid_number' as const};

  const username = process.env.AT_USERNAME!.trim();
  const host = username === 'sandbox' ? 'https://api.sandbox.africastalking.com' : 'https://api.africastalking.com';
  const body = new URLSearchParams({
    username,
    to: recipient,
    message: message.length > MAX_SMS_LENGTH ? `${message.slice(0, MAX_SMS_LENGTH - 1)}…` : message,
  });
  const senderId = process.env.AT_SENDER_ID?.trim();
  if (senderId) body.set('from', senderId);

  try {
    const response = await fetch(`${host}/version1/messaging`, {
      method: 'POST',
      headers: {
        apiKey: process.env.AT_API_KEY!.trim(),
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body,
    });
    if (!response.ok) {
      console.error('[SMS] Africa\'s Talking rejected message:', response.status, await response.text().catch(() => ''));
      return {sent: false as const, reason: 'provider_error' as const};
    }
    return {sent: true as const};
  } catch (error) {
    console.error('[SMS] Delivery failed:', error);
    return {sent: false as const, reason: 'provider_error' as const};
  }
};
