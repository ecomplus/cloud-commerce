/* Each trigger has its email subject and the respective option listed
for `mailjet_templates[].trigger` on app settings (if any) */
const mailTriggers = {
  abandoned_cart: {
    label: 'Carrinho Abandonado',
    subject: {
      pt_br: 'Finalize suas compras!',
      en_us: 'Complete your purchase',
    },
  },
  new_order: {
    label: 'Novo Pedido',
    subject: {
      pt_br: 'Pedido recebido com sucesso',
      en_us: 'Order confirmed',
    },
  },
  pending: {
    label: 'Pendente',
    subject: {
      pt_br: 'O pagamento do seu pedido está pendente',
      en_us: 'Pending payment',
    },
  },
  under_analysis: {
    label: 'Sobre Analise',
    subject: {
      pt_br: 'Seu pedido está em análise',
      en_us: 'Request under review',
    },
  },
  authorized: {
    label: 'Autorizado',
    subject: {
      pt_br: 'Seu pedido está autorizado!',
      en_us: 'Your order is authorized',
    },
  },
  unauthorized: {
    label: 'Não Autorizado',
    subject: {
      pt_br: 'Pagamento não autorizado',
      en_us: 'Your payment is unauthorized',
    },
  },
  partially_paid: {
    label: undefined,
    subject: {
      pt_br: 'Seu pedido foi parcialmente pago',
      en_us: 'Order partially paid',
    },
  },
  paid: {
    label: 'Pago',
    subject: {
      pt_br: 'Seu pagamento foi aprovado!',
      en_us: 'Your order is paid',
    },
  },
  in_dispute: {
    label: 'Em Disputa',
    subject: {
      pt_br: 'Pagamento em disputa',
      en_us: 'Payment in dispute',
    },
  },
  partially_refunded: {
    label: undefined,
    subject: {
      pt_br: 'Pagamento parcialmente estornado',
      en_us: 'Partially reversed payment',
    },
  },
  refunded: {
    label: 'Devolvido',
    subject: {
      pt_br: 'Pagamento estornado',
      en_us: 'Refunded Payment',
    },
  },
  voided: {
    label: 'Cancelado',
    subject: {
      pt_br: 'Seu pedido foi cancelado',
      en_us: 'Your order has been canceled',
    },
  },
  invoice_issued: {
    label: 'Fatura Emitida',
    subject: {
      pt_br: 'Nota Fiscal do seu pedido',
      en_us: 'Invoice of your order',
    },
  },
  in_production: {
    label: 'Em Produção',
    subject: {
      pt_br: 'Seu pedido está em produção!',
      en_us: 'Your order is in production',
    },
  },
  in_separation: {
    label: 'Em Separação',
    subject: {
      pt_br: 'Produto em separação',
      en_us: 'Separating product(s)',
    },
  },
  ready_for_shipping: {
    label: 'Pronto para Envio',
    subject: {
      pt_br: 'Seu pacote está pronto para o envio!',
      en_us: 'Your order is ready for shipping',
    },
  },
  partially_shipped: {
    label: undefined,
    subject: {
      pt_br: 'Seu pedido foi parcialmente enviado',
      en_us: 'Your order is partly shipped',
    },
  },
  shipped: {
    label: 'Enviado',
    subject: {
      pt_br: 'Seu pacote está a caminho!',
      en_us: 'Your package is on the way!',
    },
  },
  partially_delivered: {
    label: undefined,
    subject: {
      pt_br: 'Seu pedido foi parcialmente entregue',
      en_us: 'Your order is partially delivered',
    },
  },
  delivered: {
    label: 'Entregue',
    subject: {
      pt_br: 'Seu pacote foi entregue!',
      en_us: 'A shipment from your order has been delivered',
    },
  },
  returned_for_exchange: {
    label: 'Voltou para Troca',
    subject: {
      pt_br: 'Enviado para troca',
      en_us: 'Sent for exchange',
    },
  },
  received_for_exchange: {
    label: 'Recebido para Troca',
    subject: {
      pt_br: 'Pedido recebido para troca',
      en_us: 'Order received for exchange',
    },
  },
  returned: {
    label: 'Retornado',
    subject: {
      pt_br: 'Seu pedido foi retornado',
      en_us: 'Your order has returned',
    },
  },
} as const;

export type MailTrigger = keyof typeof mailTriggers;

/** Payment and fulfillment statuses only, `new_order` is inferred and carts have no status */
export const checkOrderStatus = (status?: string): status is MailTrigger => {
  return Boolean(status)
    && status !== 'abandoned_cart'
    && status !== 'new_order'
    && Object.keys(mailTriggers).includes(status as string);
};

export const getSubject = (trigger: MailTrigger, lang: string) => {
  return mailTriggers[trigger].subject[lang === 'en_us' ? 'en_us' : 'pt_br'];
};

export default mailTriggers;
