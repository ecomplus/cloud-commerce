import type { Orders } from '@cloudcommerce/types';
import { logger } from '@cloudcommerce/firebase/lib/config';

type ShippingLine = Exclude<Orders['shipping_lines'], undefined>[0];

// Situação da NF-e no Bling, 5: Autorizada, 6: Emitida DANFE
const ISSUED_INVOICE_STATUSES = [5, 6];

/*
`GET /pedidos/vendas/{id}` só devolve o ID da nota (`notaFiscal.id`): número,
série e chave de acesso precisam ser buscados em `GET /nfe/{id}`.
Falha aqui não pode impedir a atualização de status e rastreio do pedido.
*/
const getOrderInvoice = async (
  bling: { get: (url: string) => Promise<{ data: any }> },
  blingOrder: Record<string, any>,
  shippingLine: ShippingLine | undefined,
): Promise<Record<string, any> | undefined> => {
  const invoiceId = blingOrder.notaFiscal?.id;
  // Sem `numeroLoja` o pedido da loja foi achado pelo número interno do Bling e pode ser outro
  if (!(invoiceId > 0) || !blingOrder.numeroLoja || !shippingLine) {
    return undefined;
  }
  if (shippingLine.invoices?.some((invoice) => invoice.number && invoice.access_key)) {
    return undefined;
  }
  try {
    const { data: { data: nota } } = await bling.get(`/nfe/${invoiceId}`);
    if (
      !nota?.numero
      || !nota.chaveAcesso
      || !ISSUED_INVOICE_STATUSES.includes(Number(nota.situacao))
    ) {
      return undefined;
    }
    return {
      numero: nota.numero,
      serie: nota.serie,
      chaveAcesso: nota.chaveAcesso,
      // Horário de Brasília, sem fuso na resposta do Bling
      dataEmissao: nota.dataEmissao
        && `${String(nota.dataEmissao).trim().replace(' ', 'T')}-03:00`,
    };
  } catch (err: any) {
    logger.warn(`Can't get Bling invoice ${invoiceId} for order ${blingOrder.numeroLoja}`, {
      status: err.response?.status,
      message: err.message,
    });
    return undefined;
  }
};

export default getOrderInvoice;
