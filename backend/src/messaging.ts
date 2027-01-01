/** Add the real WhatsApp / SMS providers here. Until then nothing is sent, and the log says so. */
export interface Provider {
  sandbox: boolean;
  send(to: string, channel: 'whatsapp' | 'sms', template: string, vars?: Record<string, string>): Promise<{ status: string; ref: string | null }>;
}
export const sandboxProvider: Provider = {
  sandbox: true,
  async send() { return { status: 'sandbox_not_sent', ref: null }; },
};
