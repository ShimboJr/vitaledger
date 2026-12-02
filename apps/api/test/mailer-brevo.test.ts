import { afterEach, describe, expect, it, vi } from 'vitest';
import { setEnvForTests } from '../src/config/env.js';
import { clearMailOutbox, getMailOutbox, sendMail } from '../src/config/mailer.js';

describe('Brevo API Mailer', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    clearMailOutbox();
    setEnvForTests({ NODE_ENV: 'test', BREVO_API_KEY: undefined, BREVO_SENDER_EMAIL: undefined });
  });

  it('dispatches transactional email via Brevo v3 API when BREVO_API_KEY is configured in non-test mode', async () => {
    setEnvForTests({
      NODE_ENV: 'development',
      BREVO_API_KEY: 'xkeysib-demo-test-key',
      BREVO_SENDER_EMAIL: 'no-reply@vitaledger.org',
      BREVO_SENDER_NAME: 'VitaLedger Health',
    });

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ messageId: '<brevo-msg-123@brevo.com>' }), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      }),
    );

    await sendMail({
      to: 'adaeze@example.com',
      subject: 'Verify your VitaLedger account',
      text: 'Your code is 123456',
      html: '<p>Your code is <strong>123456</strong></p>',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe('https://api.brevo.com/v3/smtp/email');
    expect(init?.method).toBe('POST');
    expect((init?.headers as Record<string, string>)['api-key']).toBe('xkeysib-demo-test-key');

    const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as {
      sender: { name: string; email: string };
      to: { email: string }[];
      subject: string;
      textContent: string;
      htmlContent?: string;
    };
    expect(body.sender).toEqual({ name: 'VitaLedger Health', email: 'no-reply@vitaledger.org' });
    expect(body.to).toEqual([{ email: 'adaeze@example.com' }]);
    expect(body.subject).toBe('Verify your VitaLedger account');
    expect(body.textContent).toBe('Your code is 123456');
    expect(body.htmlContent).toBe('<p>Your code is <strong>123456</strong></p>');

    const outbox = getMailOutbox();
    expect(outbox).toHaveLength(1);
    expect(outbox[0]?.provider).toBe('brevo');
    expect(outbox[0]?.messageId).toBe('<brevo-msg-123@brevo.com>');
  });

  it('falls back to json transport in NODE_ENV=test so automated tests do not hit live Brevo', async () => {
    setEnvForTests({
      NODE_ENV: 'test',
      BREVO_API_KEY: 'xkeysib-demo-test-key',
    });

    const fetchMock = vi.spyOn(globalThis, 'fetch');

    await sendMail({
      to: 'test@example.com',
      subject: 'Test Subject',
      text: 'Hello',
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(getMailOutbox()[0]?.provider).toBe('json');
  });
});

