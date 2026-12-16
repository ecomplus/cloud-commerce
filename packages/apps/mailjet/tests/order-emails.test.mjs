import assert from 'node:assert';
import test, { beforeEach, describe } from 'node:test';
import handleApiEvent, { getOrderTrigger } from '../lib/event-to-mailjet.js';
import mailTriggers, { checkOrderStatus } from '../lib/util/mail-triggers.js';
import {
  ORDER_ID,
  appData,
  mockEvent,
  mockOrder,
  mockRecord,
  mockRequests,
} from './helpers.mjs';

const payments = (...records) => mockOrder({ payments_history: records });
const notifiedCalls = (calls) => calls.api.filter(({ key }) => key.startsWith('PATCH'));

describe('Order email trigger', () => {
  const trigger = (order, subresource = 'payments_history') => {
    return getOrderTrigger(order, subresource)?.trigger;
  };

  test('first payment notification is for new order', () => {
    assert.strictEqual(trigger(payments(mockRecord(1, 'pending', 1))), 'new_order');
    assert.strictEqual(trigger(payments(mockRecord(1, 'paid', 1))), 'new_order');
  });

  test('first payment notification keeps the status when negative or order cancelled', () => {
    ['unauthorized', 'in_dispute', 'refunded', 'voided'].forEach((status) => {
      assert.strictEqual(trigger(payments(mockRecord(1, status, 1))), status);
    });
    const order = payments(mockRecord(1, 'pending', 1));
    order.status = 'cancelled';
    assert.strictEqual(trigger(order), 'pending');
  });

  test('next notifications use last status by date, whatever the list order', () => {
    const order = payments(mockRecord(2, 'paid', 5), mockRecord(1, 'pending', 1, true));
    assert.strictEqual(trigger(order), 'paid');
    order.payments_history.reverse();
    assert.strictEqual(trigger(order), 'paid');
  });

  test('skips when already notified or with same status', () => {
    assert.strictEqual(trigger(payments(mockRecord(1, 'paid', 1, true))), undefined);
    assert.strictEqual(
      trigger(payments(mockRecord(1, 'paid', 1, true), mockRecord(2, 'paid', 2))),
      undefined,
    );
  });

  test('ignores unknown status and empty history', () => {
    assert.strictEqual(trigger(payments(mockRecord(1, 'unknown', 1))), undefined);
    assert.strictEqual(trigger(mockOrder()), undefined);
    assert.strictEqual(checkOrderStatus('new_order'), false);
    assert.strictEqual(checkOrderStatus('abandoned_cart'), false);
  });

  test('skips under analysis on first 3 minutes of the order', () => {
    const order = payments(
      mockRecord(1, 'pending', 1, true),
      mockRecord(2, 'under_analysis', 2),
    );
    assert.strictEqual(trigger(order), 'under_analysis');
    order.created_at = new Date().toISOString();
    assert.strictEqual(trigger(order), undefined);
  });

  test('fulfillments always use the status', () => {
    const order = mockOrder({ fulfillments: [mockRecord(1, 'shipped', 1)] });
    assert.strictEqual(trigger(order, 'fulfillments'), 'shipped');
  });
});

describe('Order emails', () => {
  let calls;
  let mocks;
  beforeEach(() => {
    ({ calls, mocks } = mockRequests());
    delete process.env.MAILJET_KEY;
    delete process.env.MAILJET_SECRET;
    delete process.env.MAILJET_TEMPLATE_ID;
    delete process.env.MAILJET_SENDER;
  });

  test('sends merchant template with merchant account and set customer notified', async () => {
    const order = payments(mockRecord(1, 'pending', 1));
    await handleApiEvent(mockEvent(order, ['payments_history', 'financial_status']));
    assert.strictEqual(calls.mailjet.length, 1);
    const [{
      url, user, pass, body, message,
    }] = calls.mailjet;
    assert.strictEqual(url, 'https://api.mailjet.com/v3.1/send');
    assert.deepStrictEqual([user, pass], ['app-key', 'app-secret']);
    assert.strictEqual(body.SandboxMode, false);
    assert.strictEqual(message.TemplateID, 111);
    assert.strictEqual(message.TemplateLanguage, true);
    assert.strictEqual(message.TemplateErrorDeliver, true);
    assert.deepStrictEqual(message.From, { Name: 'Minha Loja', Email: 'loja@example.com' });
    assert.deepStrictEqual(message.To, [{ Name: 'Maria', Email: 'maria@example.com' }]);
    // Template errors must not be reported to the customer
    assert.strictEqual(message.TemplateErrorReporting.Email, 'loja@example.com');
    assert.strictEqual(message.Subject, 'Pedido recebido com sucesso #1001');
    assert.strictEqual(message.Variables.number, 1001);
    assert.strictEqual(message.Variables.financial_status.current, 'pending');
    assert.deepStrictEqual(notifiedCalls(calls), [{
      key: `PATCH orders/${ORDER_ID}/payments_history/${order.payments_history[0]._id}`,
      body: { customer_notified: true },
    }]);
  });

  test('sends payment and fulfillment emails for same event', async () => {
    const order = mockOrder({
      payments_history: [mockRecord(1, 'pending', 1, true), mockRecord(2, 'paid', 2)],
      fulfillments: [mockRecord(3, 'shipped', 3)],
    });
    await handleApiEvent(mockEvent(order, ['payments_history', 'fulfillments']));
    assert.deepStrictEqual(calls.mailjet.map(({ message }) => message.TemplateID), [222, 333]);
    assert.strictEqual(notifiedCalls(calls).length, 2);
  });

  test('skips events not changing payments neither fulfillments', async () => {
    await handleApiEvent(mockEvent(payments(mockRecord(1, 'pending', 1)), ['status']));
    assert.strictEqual(calls.mailjet.length + calls.api.length, 0);
  });

  test('skips event set to ignore', async () => {
    await handleApiEvent(mockEvent(
      payments(mockRecord(1, 'pending', 1)),
      ['payments_history'],
      { ...appData, ignore_events: ['orders-anyStatusSet'] },
    ));
    assert.strictEqual(calls.mailjet.length, 0);
  });

  test('sends english subject when set', async () => {
    const data = { ...appData, lang: 'Inglês' };
    await handleApiEvent(mockEvent(payments(mockRecord(1, 'paid', 1)), ['payments_history'], data));
    assert.strictEqual(calls.mailjet[0].message.Subject, 'Order confirmed #1001');
  });

  test('sends default template with env account when merchant has no Mailjet keys', async () => {
    process.env.MAILJET_KEY = 'env-key';
    process.env.MAILJET_SECRET = 'env-secret';
    const data = { ...appData, mailjet_key: undefined, mailjet_secret: undefined };
    const order = mockOrder({ fulfillments: [mockRecord(1, 'delivered', 1)] });
    await handleApiEvent(mockEvent(order, ['fulfillments'], data));
    assert.strictEqual(calls.mailjet[0].user, 'env-key');
    assert.strictEqual(calls.mailjet[0].message.TemplateID, 3364381);
    // Merchant sender is not validated on env account (Mailjet 403), only the reply-to
    assert.deepStrictEqual(
      calls.mailjet[0].message.From,
      { Name: 'Minha Loja', Email: 'noreply@e-com.club' },
    );
    assert.strictEqual(calls.mailjet[0].message.ReplyTo.Email, 'loja@example.com');
    assert.strictEqual(calls.mailjet[0].message.TemplateErrorReporting.Email, 'loja@example.com');
    process.env.MAILJET_TEMPLATE_ID = '999';
    await handleApiEvent(mockEvent(order, ['fulfillments'], data));
    assert.strictEqual(calls.mailjet[1].message.TemplateID, 999);
    // Merchant template is still used with env account
    const paidOrder = payments(mockRecord(1, 'pending', 1, true), mockRecord(2, 'paid', 2));
    await handleApiEvent(mockEvent(paidOrder, ['payments_history'], data));
    assert.strictEqual(calls.mailjet[2].user, 'env-key');
    assert.strictEqual(calls.mailjet[2].message.TemplateID, 222);
  });

  test('keeps merchant account and sender for triggers with no template', async () => {
    // Merchant sender is not validated on env account
    process.env.MAILJET_KEY = 'env-key';
    process.env.MAILJET_SECRET = 'env-secret';
    const order = mockOrder({ fulfillments: [mockRecord(1, 'delivered', 1)] });
    await handleApiEvent(mockEvent(order, ['fulfillments']));
    assert.strictEqual(calls.mailjet.length, 1);
    const { user, message } = calls.mailjet[0];
    assert.strictEqual(user, 'app-key');
    assert.strictEqual(message.From.Email, 'loja@example.com');
    assert.strictEqual(message.TemplateID, undefined);
    assert.ok(message.HTMLPart);
  });

  test('merchant account and template have priority over env', async () => {
    process.env.MAILJET_KEY = 'env-key';
    process.env.MAILJET_SECRET = 'env-secret';
    const order = mockOrder({ fulfillments: [mockRecord(1, 'shipped', 1)] });
    await handleApiEvent(mockEvent(order, ['fulfillments']));
    assert.strictEqual(calls.mailjet[0].user, 'app-key');
    assert.strictEqual(calls.mailjet[0].message.TemplateID, 333);
  });

  test('sends default HTML email with merchant account when there is no template', async () => {
    const order = mockOrder({ fulfillments: [mockRecord(1, 'delivered', 1)] });
    await handleApiEvent(mockEvent(order, ['fulfillments']));
    const { user, message } = calls.mailjet[0];
    assert.strictEqual(user, 'app-key');
    assert.strictEqual(message.TemplateID, undefined);
    assert.match(message.HTMLPart, /Maria/);
    assert.match(message.HTMLPart, /110,00/);
    assert.strictEqual(notifiedCalls(calls).length, 1);
  });

  test('has default HTML email for all order triggers', async () => {
    const statuses = Object.keys(mailTriggers).filter((status) => checkOrderStatus(status));
    assert.strictEqual(statuses.length, 21);
    for (let i = 0; i < statuses.length; i++) {
      const status = statuses[i];
      calls.mailjet = [];
      const order = mockOrder({ fulfillments: [mockRecord(1, status, 1)] });
      const data = { ...appData, mailjet_templates: [] };
      // eslint-disable-next-line no-await-in-loop
      await handleApiEvent(mockEvent(order, ['fulfillments'], data));
      assert.ok(calls.mailjet[0]?.message.HTMLPart.length > 500, status);
    }
  });

  test('falls back to default HTML email when template is not found on account', async () => {
    mocks.mailjet = (message) => message.TemplateID && {
      status: 400,
      data: { Messages: [{ Status: 'error', Errors: [{ ErrorCode: 'send-0010' }] }] },
    };
    await handleApiEvent(mockEvent(payments(mockRecord(1, 'paid', 1)), ['payments_history']));
    assert.strictEqual(calls.mailjet.length, 2);
    assert.ok(calls.mailjet[1].message.HTMLPart);
    assert.strictEqual(notifiedCalls(calls).length, 1);
  });

  test('does not retry neither set notified on Mailjet client errors', async () => {
    mocks.mailjet = () => ({ status: 401, data: { ErrorMessage: 'Unauthorized' } });
    await handleApiEvent(mockEvent(payments(mockRecord(1, 'paid', 1)), ['payments_history']));
    assert.strictEqual(calls.mailjet.length, 1);
    assert.strictEqual(notifiedCalls(calls).length, 0);
  });

  test('does not set notified when Mailjet responds 200 with message error', async () => {
    mocks.mailjet = () => ({
      data: { Messages: [{ Status: 'error', Errors: [{ StatusCode: 403, ErrorCode: 'send-0008' }] }] },
    });
    await handleApiEvent(mockEvent(payments(mockRecord(1, 'paid', 1)), ['payments_history']));
    assert.strictEqual(notifiedCalls(calls).length, 0);
  });

  test('throws to retry on Mailjet unavailable, with no credentials on error', async () => {
    mocks.mailjet = () => ({ status: 503, data: 'Unavailable' });
    await assert.rejects(
      handleApiEvent(mockEvent(payments(mockRecord(1, 'paid', 1)), ['payments_history'])),
      (err) => {
        assert.strictEqual(err.name, 'MailjetError');
        assert.strictEqual(err.config, undefined);
        return true;
      },
    );
    assert.strictEqual(notifiedCalls(calls).length, 0);
  });

  test('does not throw when email is sent but order update fails', async () => {
    mocks.api = (key) => key.startsWith('PATCH') && { status: 400, data: { error_code: 1 } };
    await handleApiEvent(mockEvent(payments(mockRecord(1, 'paid', 1)), ['payments_history']));
    assert.strictEqual(calls.mailjet.length, 1);
  });

  test('skips when there are no Mailjet keys', async () => {
    const data = { mailjet_templates: appData.mailjet_templates };
    await handleApiEvent(mockEvent(payments(mockRecord(1, 'paid', 1)), ['payments_history'], data));
    assert.strictEqual(calls.mailjet.length, 0);
    assert.strictEqual(notifiedCalls(calls).length, 0);
  });

  test('skips when customer is not found', async () => {
    mocks.api = (key) => key.startsWith('GET customers') && { status: 404, data: {} };
    await handleApiEvent(mockEvent(payments(mockRecord(1, 'paid', 1)), ['payments_history']));
    assert.strictEqual(calls.mailjet.length, 0);
  });
});
