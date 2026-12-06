import { BadRequestException } from '@nestjs/common';
import { day } from '../core/domain';
import type { OpportunityInput } from './opportunity.dto';

export function validateDeadline(item: Pick<OpportunityInput, 'type' | 'expiresAt' | 'startAt'>, now: Date) {
  const limit = now.getTime() + (item.type === 'JOB' ? 30 : 15) * day;
  if (item.expiresAt <= now || item.expiresAt.getTime() > limit) {
    throw new BadRequestException(item.type === 'JOB' ? 'Informe um prazo futuro de até 30 dias.' : 'Informe um prazo futuro de até 15 dias.');
  }
  if (item.type === 'GIG' && item.startAt && item.expiresAt > item.startAt) {
    throw new BadRequestException('O prazo do bico deve terminar até o início da execução.');
  }
}

export function prepareOpportunity(item: OpportunityInput, now: Date) {
  validateDeadline(item, now);
  if (item.type === 'JOB' && !item.contractType) throw new BadRequestException('Informe a modalidade da vaga.');
  if (item.type === 'GIG' && (!item.startAt || !item.endAt || item.endAt <= item.startAt)) {
    throw new BadRequestException('Informe início e fim válidos para a execução do bico.');
  }
  const priced = item.payDisclosure === 'FIXED' || item.payDisclosure === 'RANGE';
  const payMin = priced ? item.payMin : null;
  const payMax = item.payDisclosure === 'FIXED' ? payMin : priced ? item.payMax : null;
  if (priced && (!item.payUnit || !payMin || !payMax || Number(payMin) <= 0 || Number(payMax) < Number(payMin))) {
    throw new BadRequestException('Informe uma remuneração positiva, faixa válida e unidade.');
  }
  if (item.type === 'GIG' && (item.payUnit === 'MONTH' && priced || item.payDisclosure === 'NOT_DISCLOSED')) {
    throw new BadRequestException('Para bicos, informe hora, diária, valor por serviço ou a combinar.');
  }
  const external = item.applicationChannel === 'EXTERNAL';
  if (external && (!item.sourceUrl || !item.sourceName || !item.sourcePublishedAt || item.sourcePublishedAt > now)) {
    throw new BadRequestException('Informe a fonte, a data original e o link HTTPS para a candidatura externa.');
  }
  return {
    ...item, payMin, payMax, payUnit: priced ? item.payUnit : null,
    contractType: item.type === 'JOB' ? item.contractType : null,
    startAt: item.type === 'GIG' ? item.startAt : null, endAt: item.type === 'GIG' ? item.endAt : null,
    sourceUrl: external ? item.sourceUrl : null, sourceName: external ? item.sourceName : null,
    sourcePublishedAt: external ? item.sourcePublishedAt : null,
  };
}
