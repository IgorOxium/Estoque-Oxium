import { describe, it, expect, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import fs from 'node:fs'
import path from 'node:path'
import { AdminDashboardClient } from '../src/app/admin/AdminDashboardClient'
import { TransferenciasAdminClient } from '../src/app/admin/transferencias/TransferenciasAdminClient'
import { OperacoesPdvClient } from '../src/app/pdv/operacoes/OperacoesPdvClient'
import AppError from '../src/app/error'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}))

vi.mock('@/app/actions/inventory', () => ({
  recordSaleAction: vi.fn(), reportStockBlockAction: vi.fn(), physicalWriteoffAction: vi.fn(),
  recordCustomerReturnAction: vi.fn(), submitInventoryCountAction: vi.fn(),
}))
vi.mock('@/app/actions/transfers', () => ({
  proposeTransferAction: vi.fn(), cancelTransferAction: vi.fn(), dispatchTransferAction: vi.fn(),
  receiveTransferAction: vi.fn(), regularizeTransitAction: vi.fn(), resolveTransferDivergenceAction: vi.fn(), respondReplenishmentAction: vi.fn(),
}))

function preview(name: string, markup: string) {
  if (process.env.OXIUM_WRITE_PREVIEWS !== '1') return
  const directory = path.resolve('.test-preview')
  fs.mkdirSync(directory, { recursive: true })
  fs.writeFileSync(path.join(directory, `${name}.html`), `<!doctype html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/styles.css"><title>OXIUM — teste com dados fictícios</title></head><body class="bg-[#09090b] text-zinc-100"><main class="max-w-7xl mx-auto p-4 md:p-8">${markup}</main></body></html>`)
}

const locations = [
  { id: 'central', code: 'CENTRAL', name: 'Central OXIUM', type: 'central' as const },
  { id: 'pdv-a', code: 'PDV-A', name: 'PDV Piloto', type: 'pdv' as const },
]
const variants = ['OX-NEX', 'OX-FRV'].map((sku) => ({
  id: sku, sku, flavor: sku === 'OX-NEX' ? 'Nexus Limão' : 'Frutas Vermelhas', presentation: 'Pote 300g', default_min_qty: 5,
  products: { name: 'OXIUM Nexus', category: 'Suplementos' },
}))

describe('Telas administrativas com dados fictícios', () => {
  it('diferencia zero aprovado de SKU ainda sem contagem', () => {
    const html = renderToStaticMarkup(<AdminDashboardClient locations={locations} variants={variants} balances={[]} thresholds={[]} transitLines={[]} pendingCountsCount={0}
      openings={locations.map((location) => ({ location_id: location.id, variant_id: 'OX-NEX', status: 'approved' }))} />)
    const rows = html.match(/<tr[\s\S]*?<\/tr>/g) ?? []
    const known = rows.find((row) => row.includes('Nexus Limão'))!
    const pending = rows.find((row) => row.includes('Frutas Vermelhas'))!
    expect(known).not.toContain('Inventário pendente')
    expect(known).toContain('>0</td>')
    expect(pending).toContain('Inventário pendente')
    preview('dashboard', html)
  })

  it('oferece quantidade por linha e bloqueio no recebimento reverso, e revisão de propostas', () => {
    const base = { id: 'reverse', code: 'TRF-TESTE-001', direction: 'pdv_to_central' as const,
      from_location_id: 'pdv-a', to_location_id: 'central', status: 'in_transit', version: 1,
      replenishment_request_id: null, notes: null, decision_reason: null, created_at: '2026-12-11T12:00:00Z',
      from_loc: locations[1], to_loc: locations[0], transfer_divergences: [], transfer_events: [],
      transfer_lines: [{ id: 'line', lot_id: 'lot', proposed_qty: 5, dispatched_qty: 5, received_qty: 2, returned_qty: 0, written_off_qty: 0,
        product_variants: { sku: 'OX-NEX', flavor: 'Nexus Limão' }, lots: { lot_code: 'LOTE-NEX-01', expiration_date: '2027-05-01' } }],
    }
    const html = renderToStaticMarkup(<TransferenciasAdminClient actorId="admin-test" locations={locations} balances={[]} requests={[]}
      transfers={[base, { ...base, id: 'proposal', code: 'TRF-TESTE-002', direction: 'central_to_pdv', status: 'approved', from_location_id: 'central', to_location_id: 'pdv-a', from_loc: locations[0], to_loc: locations[1] }]} />)
    expect(html).toContain('Quantidade recebida agora')
    expect(html).toContain('max="3"')
    expect(html).toContain('Confirmar lote vencido em trânsito como bloqueado')
    expect(html).toContain('Revisar proposta')
    expect(html).toContain('Salvar rascunho')
    preview('transfers', html)
  })

  it('disponibiliza operação da Central com referência de pedido', () => {
    const html = renderToStaticMarkup(<OperacoesPdvClient actorId="admin-test" centralMode myLocations={[
      { ...locations[0], city: null, active: true },
    ]} balances={[]} variants={variants} lots={[]} />)
    expect(html).toContain('Operações da Central')
    expect(html).toContain('pedidos online')
    expect(html).toContain('name="referenceCode"')
    expect(html).not.toContain('value="pdv-a"')
    preview('central', html)
  })

  it('centraliza a página de erro e deixa o botão de tentar novamente clicável', () => {
    const html = renderToStaticMarkup(<AppError error={new Error('Falha')} reset={() => {}} />)
    expect(html).toContain('items-center justify-center')
    expect(html).toContain('text-center')
    expect(html).toContain('cursor-pointer')
    expect(html).toContain('Tentar novamente')
  })
})
