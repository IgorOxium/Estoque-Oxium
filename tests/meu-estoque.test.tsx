import { describe, it, expect, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  MeuEstoqueClient,
  partitionUnitStock,
  type MeuEstoqueBalance,
  type MeuEstoqueVariant,
} from '../src/app/pdv/MeuEstoqueClient'
import type { UserLocation } from '../src/lib/supabase/auth'

vi.mock('@/app/actions/transfers', () => ({
  createReplenishmentRequestAction: vi.fn(),
}))

const pdvA: UserLocation = {
  id: 'pdv-a',
  code: 'PDV-NEXXUS',
  name: 'Nexxus Training',
  type: 'pdv',
  city: 'João Monlevade - MG',
  active: true,
}

const pdvB: UserLocation = {
  id: 'pdv-b',
  code: 'PDV-AURUM',
  name: 'Aurum Community Fitness',
  type: 'pdv',
  city: 'Belo Horizonte - MG',
  active: true,
}

const centralLoc: UserLocation = {
  id: 'central',
  code: 'CENTRAL',
  name: 'Central OXIUM',
  type: 'central',
  city: 'Belo Horizonte - MG',
  active: true,
}

const variants: MeuEstoqueVariant[] = [
  { id: 'v-nex', sku: 'OX-NEX', flavor: 'Limão', productName: 'Nexus - Pré treino' },
  { id: 'v-col', sku: 'OX-COL', flavor: 'Padrão', productName: 'Oxium Collagen' },
  { id: 'v-cre', sku: 'OX-CRE', flavor: 'Padrão', productName: 'Oxium Creatine300' },
  { id: 'v-5mg', sku: 'OX-5MG', flavor: 'Padrão', productName: 'Oxium 5MAG' },
]

const balances: MeuEstoqueBalance[] = [
  {
    location_id: 'pdv-a',
    variant_id: 'v-nex',
    lot_id: 'lot-nex-1',
    available_qty: 12,
    blocked_qty: 2,
    lot_code: 'LOTE-NEX-01',
    expiration_date: '2027-06-01',
  },
  {
    location_id: 'pdv-a',
    variant_id: 'v-col',
    lot_id: 'lot-col-1',
    available_qty: 5,
    blocked_qty: 0,
    lot_code: 'LOTE-COL-01',
    expiration_date: '2027-08-01',
  },
  {
    location_id: 'pdv-b',
    variant_id: 'v-cre',
    lot_id: 'lot-cre-1',
    available_qty: 9,
    blocked_qty: 0,
    lot_code: 'LOTE-CRE-01',
    expiration_date: '2027-09-01',
  },
]

const openings = [
  // PDV A: v-nex aprovado, v-col ainda pendente (mesmo com saldo), v-cre zero confirmado, v-5mg sem contagem
  { location_id: 'pdv-a', variant_id: 'v-nex', status: 'approved' },
  { location_id: 'pdv-a', variant_id: 'v-cre', status: 'approved' },
  // PDV B: v-cre aprovado (9 un.), demais sem contagem
  { location_id: 'pdv-b', variant_id: 'v-cre', status: 'approved' },
]

describe('Tela Meu Estoque (PDV)', () => {
  it('separa corretamente estoque positivo, zero confirmado e inventário pendente', () => {
    const res = partitionUnitStock('pdv-a', variants, balances, openings)
    expect(res.withStock.map((i) => `${i.displayName}:${i.totalPhysical}:${i.hasApprovedOpening}`)).toEqual([
      'Nexus - Pré treino — Limão:14:true',
      'Oxium Collagen:5:false',
    ])
    expect(res.withoutStock.map((i) => i.displayName)).toEqual(['Oxium Creatine300'])
    expect(res.pendingInventory.map((i) => i.displayName)).toEqual(['Oxium 5MAG'])
  })

  it('aba padrão "Com estoque" mostra apenas produtos com saldo positivo, contadores e layout limpo sem SKU/disponível/mínimo', () => {
    const html = renderToStaticMarkup(
      <MeuEstoqueClient
        actorId="u1"
        locations={[pdvA]}
        variants={variants}
        balances={balances}
        openings={openings}
        pendingTransfers={[{ id: 't1', from_location_id: 'central', to_location_id: 'pdv-a' }]}
      />
    )

    expect(html).toContain('Nexxus Training')
    expect(html).toContain('Registrar Venda')
    expect(html).toContain('Remessas (1)')
    expect(html).toContain('Com estoque (2)')
    expect(html).toContain('Sem estoque (1)')
    expect(html).toContain('Inventário pendente (1)')

    // Itens com saldo positivo + tag Inventário pendente apenas no não confirmado
    expect(html).toContain('Nexus - Pré treino — Limão')
    expect(html).toContain('>14<')
    expect(html).toContain('Oxium Collagen')
    expect(html).toContain('>5<')

    // Removidos da visão principal
    expect(html).not.toContain('OX-NEX')
    expect(html).not.toContain('OX-COL')
    expect(html).not.toContain('Disponível p/ venda')
    expect(html).not.toContain('Estoque adequado')
    expect(html).not.toContain('Abaixo do mínimo')
    expect(html).not.toContain('Oxium Creatine300')
    expect(html).not.toContain('Oxium 5MAG')
    expect(html).not.toContain('id="pdv-unit-select"')
  })

  it('exibe lotes e validades apenas quando o item está expandido', () => {
    const collapsedHtml = renderToStaticMarkup(
      <MeuEstoqueClient
        actorId="u1"
        locations={[pdvA]}
        variants={variants}
        balances={balances}
        openings={openings}
        pendingTransfers={[]}
      />
    )
    expect(collapsedHtml).not.toContain('LOTE-NEX-01')

    const expandedHtml = renderToStaticMarkup(
      <MeuEstoqueClient
        actorId="u1"
        locations={[pdvA]}
        variants={variants}
        balances={balances}
        openings={openings}
        pendingTransfers={[]}
        initialExpandedVariantId="v-nex"
      />
    )
    expect(expandedHtml).toContain('Lotes e Validades')
    expect(expandedHtml).toContain('Lote LOTE-NEX-01')
    expect(expandedHtml).toContain('Apto: 12')
    expect(expandedHtml).toContain('Bloqueado: 2')
  })

  it('aba "Sem estoque" lista zeros confirmados com botão e formulário rápido de reposição', () => {
    const html = renderToStaticMarkup(
      <MeuEstoqueClient
        actorId="u1"
        locations={[pdvA]}
        variants={variants}
        balances={balances}
        openings={openings}
        pendingTransfers={[]}
        initialTab="sem_estoque"
        initialReplenishVariantId="v-cre"
      />
    )
    expect(html).toContain('Oxium Creatine300')
    expect(html).toContain('Saldo confirmado: 0 un.')
    expect(html).toContain('Solicitar reposição')
    expect(html).toContain('Oxium Creatine300 · Nexxus Training')
    expect(html).toContain('Enviar Solicitação')
    expect(html).not.toContain('Oxium 5MAG')
  })

  it('aba "Inventário pendente" lista apenas produtos sem contagem confirmada e sem saldo positivo', () => {
    const html = renderToStaticMarkup(
      <MeuEstoqueClient
        actorId="u1"
        locations={[pdvA]}
        variants={variants}
        balances={balances}
        openings={openings}
        pendingTransfers={[]}
        initialTab="inventario_pendente"
      />
    )
    expect(html).toContain('Oxium 5MAG')
    expect(html).toContain('Contagem inicial ainda não confirmada')
    expect(html).not.toContain('Oxium Creatine300')
    expect(html).not.toContain('Oxium Collagen')
  })

  it('exibe mensagem amigável e atalho quando nenhum produto possui estoque na unidade', () => {
    const html = renderToStaticMarkup(
      <MeuEstoqueClient
        actorId="u1"
        locations={[pdvA]}
        variants={variants}
        balances={[]}
        openings={[{ location_id: 'pdv-a', variant_id: 'v-cre', status: 'approved' }]}
        pendingTransfers={[]}
      />
    )
    expect(html).toContain('Com estoque (0)')
    expect(html).toContain('Nenhum produto com estoque confirmado nesta unidade no momento.')
    expect(html).toContain('Ver sem estoque (1)')
    expect(html).toContain('Ver inventário pendente (3)')
  })

  it('disponibiliza seletor apenas para PDVs vinculados quando há múltiplas unidades e nunca exibe a Central', () => {
    const html = renderToStaticMarkup(
      <MeuEstoqueClient
        actorId="u1"
        locations={[centralLoc, pdvA, pdvB]}
        variants={variants}
        balances={balances}
        openings={openings}
        pendingTransfers={[]}
        initialSelectedLocationId="pdv-b"
      />
    )
    expect(html).toContain('id="pdv-unit-select"')
    expect(html).toContain('Nexxus Training')
    expect(html).toContain('Aurum Community Fitness')
    expect(html).not.toContain('Central OXIUM')
    // No PDV B, somente Oxium Creatine300 tem saldo positivo (9 un.)
    expect(html).toContain('Com estoque (1)')
    expect(html).toContain('Oxium Creatine300')
    expect(html).toContain('>9<')
  })
})
