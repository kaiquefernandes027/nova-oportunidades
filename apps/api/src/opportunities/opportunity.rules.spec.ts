import { prepareOpportunity, validateDeadline } from './opportunity.rules';
import type { OpportunityInput } from './opportunity.dto';

const now = new Date('2027-02-01T15:00:00Z');
const job: OpportunityInput = {
  title: 'Auxiliar de loja', description: 'Apoio nas tarefas de organização do estoque.', type: 'JOB',
  categoryId: '11111111-1111-4111-8111-111111111111', neighborhoodId: '22222222-2222-4222-8222-222222222222',
  contractType: 'Emprego CLT', expiresAt: new Date('2027-02-15T00:00:00Z'), positions: 1,
  payDisclosure: 'FIXED', payMin: '1800.00', payUnit: 'MONTH', applicationChannel: 'INTERNAL',
};

describe('publicação de oportunidades', () => {
  it('normaliza o valor fixo e descarta a fonte em vagas internas', () => {
    expect(prepareOpportunity({ ...job, sourceName: 'Fonte', sourceUrl: 'https://example.org' }, now)).toMatchObject({
      payMin: '1800.00', payMax: '1800.00', sourceName: null, sourceUrl: null,
    });
  });

  it('rejeita faixa incoerente e oportunidade externa sem procedência', () => {
    expect(() => prepareOpportunity({ ...job, payDisclosure: 'RANGE', payMax: '1600' }, now)).toThrow('faixa válida');
    expect(() => prepareOpportunity({ ...job, applicationChannel: 'EXTERNAL' }, now)).toThrow('link HTTPS');
  });

  it('limita a validade conforme a modalidade e o início da execução', () => {
    expect(() => validateDeadline({ type: 'JOB', expiresAt: new Date('2027-03-05'), startAt: null }, now)).toThrow('30 dias');
    expect(() => validateDeadline({ type: 'GIG', expiresAt: new Date('2027-02-17'), startAt: new Date('2027-02-18') }, now)).toThrow('15 dias');
    expect(() => validateDeadline({ type: 'GIG', expiresAt: new Date('2027-02-03'), startAt: new Date('2027-02-02') }, now)).toThrow('início da execução');
  });
});
