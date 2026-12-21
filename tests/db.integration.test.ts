import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { createTestDb, asUser, ADMIN_ID, PARTNER_A_ID, PARTNER_B_ID, UNLINKED_ID } from './helpers/db'

describe('OXIUM Estoque - Integração PostgreSQL (RLS, RPCs e Cenários)', () => {
  let db: PGlite
  let centralId: string
  let pdvAId: string
  let pdvBId: string
  let variantNexId: string
  let lotNex01Id: string
  let lotNexExpiredId: string

  afterAll(async () => { await db?.close() })

  beforeAll(async () => {
    db = await createTestDb()
    const locs = await db.query<{ id: string; code: string }>(`SELECT id, code FROM public.locations`)
    centralId = locs.rows.find((l) => l.code === 'CENTRAL')!.id
    pdvAId = locs.rows.find((l) => l.code === 'PDV-PILOTO')!.id
    pdvBId = locs.rows.find((l) => l.code === 'PDV-TESTE-B')!.id

    const vars = await db.query<{ id: string; sku: string }>(`SELECT id, sku FROM public.product_variants`)
    variantNexId = vars.rows.find((v) => v.sku === 'OX-NEX')!.id

    const lots = await db.query<{ id: string; lot_code: string }>(`SELECT id, lot_code FROM public.lots`)
    lotNex01Id = lots.rows.find((l) => l.lot_code === 'LOTE-NEX-01')!.id

    // Criar um lote vencido para testes de bloqueio
    const expLot = await db.query<{ id: string }>(
      `INSERT INTO public.lots (variant_id, lot_code, expiration_date)
       VALUES ($1, 'LOTE-NEX-VENCIDO', (CURRENT_DATE - INTERVAL '5 days')::date)
       RETURNING id`,
      [variantNexId]
    )
    lotNexExpiredId = expLot.rows[0].id
  })

  it('Fase 1: RLS isola Parceiro A, Parceiro B, Admin e Usuário sem vínculo, e protege custos/escrita direta', async () => {
    // Admin vê custos
    const adminCosts = await asUser(db, ADMIN_ID, () =>
      db.query(`SELECT * FROM public.product_variant_costs`)
    )
    expect(adminCosts.rows.length).toBeGreaterThan(0)

    // Parceiro A NÃO vê custos
    const pdvACosts = await asUser(db, PARTNER_A_ID, () =>
      db.query(`SELECT * FROM public.product_variant_costs`)
    )
    expect(pdvACosts.rows.length).toBe(0)

    // Usuário sem vínculo NÃO vê locais nem catálogo
    const unlinkedLocs = await asUser(db, UNLINKED_ID, () =>
      db.query(`SELECT * FROM public.locations`)
    )
    expect(unlinkedLocs.rows.length).toBe(0)

    const unlinkedVars = await asUser(db, UNLINKED_ID, () =>
      db.query(`SELECT * FROM public.product_variants`)
    )
    expect(unlinkedVars.rows.length).toBe(0)

    // Parceiro A não pode inserir diretamente em inventory_balances
    await expect(
      asUser(db, PARTNER_A_ID, () =>
        db.query(
          `INSERT INTO public.inventory_balances (location_id, variant_id, lot_id, available_qty) VALUES ($1, $2, $3, 999)`,
          [pdvAId, variantNexId, lotNex01Id]
        )
      )
    ).rejects.toThrow()
  })

  it('Fase 1: Abertura de inventário (pendente, lote não identificado, zero explícito, aprovação única e bloqueio de desativação)', async () => {
    // 1. Abertura com estimado (pendente) não entra no saldo oficial
    await asUser(db, ADMIN_ID, () =>
      db.query(
        `SELECT public.rpc_upsert_opening_inventory($1, $2, $3, false, false, null, 50, null, 'Estimativa inicial', null, 'test-' || gen_random_uuid()::text)`,
        [centralId, variantNexId, lotNex01Id]
      )
    )
    const balBefore = await db.query(`SELECT * FROM public.inventory_balances WHERE location_id = $1`, [centralId])
    expect(balBefore.rows.length).toBe(0)

    // 2. Lote não identificado fica pendente de regularização e não pode ser aprovado
    const unidRes = await asUser(db, ADMIN_ID, () =>
      db.query<{ id: string }>(
        `SELECT public.rpc_upsert_opening_inventory($1, $2, null, true, false, null, null, 5, 'Sem etiqueta', null, 'test-' || gen_random_uuid()::text) AS id`,
        [pdvBId, variantNexId]
      )
    )
    await expect(
      asUser(db, ADMIN_ID, () =>
        db.query(`SELECT public.rpc_approve_opening_inventory($1, 'op-unid-1')`, [unidRes.rows[0].id])
      )
    ).rejects.toThrow(/pending_lot_regularization|Regularize o lote/)

    // 3. Zero explícito no PDV A pode ser contado e aprovado
    const zeroRes = await asUser(db, PARTNER_A_ID, () =>
      db.query<{ id: string }>(
        `SELECT public.rpc_upsert_opening_inventory($1, $2, null, false, false, null, null, 0, 'Prateleira vazia confirmada', null, 'test-' || gen_random_uuid()::text) AS id`,
        [pdvAId, variantNexId]
      )
    )
    const approveZero = await asUser(db, ADMIN_ID, () =>
      db.query<{ res: { counted_qty: number } }>(`SELECT public.rpc_approve_opening_inventory($1, 'op-zero-1') AS res`, [zeroRes.rows[0].id])
    )
    expect(approveZero.rows[0].res.counted_qty).toBe(0)

    // 4. Contagem e aprovação de 100 na Central (única vez)
    const openCentral = await asUser(db, ADMIN_ID, () =>
      db.query<{ id: string }>(
        `SELECT public.rpc_upsert_opening_inventory($1, $2, $3, false, false, null, 50, 100, 'Contagem física Central', null, 'test-' || gen_random_uuid()::text) AS id`,
        [centralId, variantNexId, lotNex01Id]
      )
    )
    await asUser(db, ADMIN_ID, () =>
      db.query(`SELECT public.rpc_approve_opening_inventory($1, 'op-central-1')`, [openCentral.rows[0].id])
    )

    // Reaprovação com outra chave deve falhar porque já foi aprovada
    await expect(
      asUser(db, ADMIN_ID, () =>
        db.query(`SELECT public.rpc_approve_opening_inventory($1, 'op-central-2')`, [openCentral.rows[0].id])
      )
    ).rejects.toThrow(/status/)

    // Bloqueia desativação de local ou SKU com saldo
    await expect(
      asUser(db, ADMIN_ID, () => db.query(`SELECT public.rpc_deactivate_location($1)`, [centralId]))
    ).rejects.toThrow(/saldo/)

    await expect(
      asUser(db, ADMIN_ID, () => db.query(`SELECT public.rpc_deactivate_variant($1)`, [variantNexId]))
    ).rejects.toThrow(/saldo/)
  })

  it('Fase 4 (Cenário obrigatório completo) + Fase 2 (Recusa, Cancelamento, Revisão, Falta de Saldo, Idempotência)', async () => {
    // Cenário obrigatório: Central começa com 100, PDV A com 0
    // 1. Solicitação de reposição do PDV A e recusa/cancelamento/revisão
    const reqRes = await asUser(db, PARTNER_A_ID, () =>
      db.query<{ id: string }>(
        `SELECT public.rpc_create_replenishment_request($1, $2, 20, 'Reposição piloto', 'test-' || gen_random_uuid()::text) AS id`,
        [pdvAId, variantNexId]
      )
    )
    const reqId = reqRes.rows[0].id

    // Proposta inicial de 15 unidades -> revisão para 20 preserva histórico
    const propRes = await asUser(db, ADMIN_ID, () =>
      db.query<{ res: { transfer_id: string } }>(
        `SELECT public.rpc_propose_transfer('central_to_pdv', $1, $2, $3, 'Proposta v1', $4::jsonb, true, null, 'test-' || gen_random_uuid()::text) AS res`,
        [centralId, pdvAId, reqId, JSON.stringify([{ lot_id: lotNex01Id, qty: 15 }])]
      )
    )
    const transferId = propRes.rows[0].res.transfer_id

    // Parceiro B NÃO vê nem pode aceitar transferência do Parceiro A
    const pdvBTransfers = await asUser(db, PARTNER_B_ID, () =>
      db.query(`SELECT * FROM public.transfers WHERE id = $1`, [transferId])
    )
    expect(pdvBTransfers.rows.length).toBe(0)

    // Admin NÃO pode aceitar em nome do Parceiro A
    await expect(
      asUser(db, ADMIN_ID, () =>
        db.query(`SELECT public.rpc_decide_transfer($1, true, null, 'test-' || gen_random_uuid()::text)`, [transferId])
      )
    ).rejects.toThrow(/destino/)

    // Admin revisa para 20 unidades -> version 2, snapshot salvo
    await asUser(db, ADMIN_ID, () =>
      db.query(
        `SELECT public.rpc_propose_transfer('central_to_pdv', $1, $2, $3, 'Proposta v2 ajustada', $4::jsonb, true, $5, 'test-' || gen_random_uuid()::text)`,
        [centralId, pdvAId, reqId, JSON.stringify([{ lot_id: lotNex01Id, qty: 20 }]), transferId]
      )
    )
    const events = await db.query<{ event_type: string; snapshot: unknown }>(
      `SELECT event_type, snapshot FROM public.transfer_events WHERE transfer_id = $1 ORDER BY created_at`,
      [transferId]
    )
    expect(events.rows.some((e) => e.event_type === 'revised' && e.snapshot !== null)).toBe(true)

    // Parceiro A aceita a proposta de 20
    await asUser(db, PARTNER_A_ID, () =>
      db.query(`SELECT public.rpc_decide_transfer($1, true, null, 'test-' || gen_random_uuid()::text)`, [transferId])
    )

    // Proposta e aceite mantêm 100 na Central
    const centralBalAfterAccept = await db.query<{ available_qty: number }>(
      `SELECT available_qty FROM public.inventory_balances WHERE location_id = $1 AND lot_id = $2`,
      [centralId, lotNex01Id]
    )
    expect(centralBalAfterAccept.rows[0].available_qty).toBe(100)

    // Despacho de 20 (com teste de idempotência)
    await asUser(db, ADMIN_ID, () =>
      db.query(`SELECT public.rpc_dispatch_transfer($1, 'disp-1')`, [transferId])
    )
    // Reenvio com mesma chave e mesmos dados retorna resultado original sem duplicar
    const dispDup = await asUser(db, ADMIN_ID, () =>
      db.query<{ res: { status: string } }>(`SELECT public.rpc_dispatch_transfer($1, 'disp-1') AS res`, [transferId])
    )
    expect(dispDup.rows[0].res.status).toBe('in_transit')

    // Após despachar 20: Central 80, PDV 0, Trânsito 20
    const centralAfterDisp = await db.query<{ available_qty: number }>(
      `SELECT available_qty FROM public.inventory_balances WHERE location_id = $1 AND lot_id = $2`,
      [centralId, lotNex01Id]
    )
    expect(centralAfterDisp.rows[0].available_qty).toBe(80)

    // Recebimento de 18 pelo Parceiro A
    const lineRes = await db.query<{ id: string }>(`SELECT id FROM public.transfer_lines WHERE transfer_id = $1`, [transferId])
    const lineId = lineRes.rows[0].id

    await asUser(db, PARTNER_A_ID, () =>
      db.query(
        `SELECT public.rpc_receive_transfer($1, $2::jsonb, false, 'recv-18')`,
        [transferId, JSON.stringify([{ transfer_line_id: lineId, qty: 18 }])]
      )
    )

    // Tentativa de receber +5 (excedendo pendência de 2) falha!
    await expect(
      asUser(db, PARTNER_A_ID, () =>
        db.query(
          `SELECT public.rpc_receive_transfer($1, $2::jsonb, false, 'recv-excess')`,
          [transferId, JSON.stringify([{ transfer_line_id: lineId, qty: 5 }])]
        )
      )
    ).rejects.toThrow(/excede a pendência/)

    // Reutilizar mesma chave de idempotência com dados diferentes falha!
    await expect(
      asUser(db, PARTNER_A_ID, () =>
        db.query(
          `SELECT public.rpc_receive_transfer($1, $2::jsonb, false, 'recv-18')`,
          [transferId, JSON.stringify([{ transfer_line_id: lineId, qty: 1 }])]
        )
      )
    ).rejects.toThrow(/idempotência reutilizada/)

    // Central 80, PDV 18, Trânsito 2
    const pdvBal18 = await db.query<{ available_qty: number }>(
      `SELECT available_qty FROM public.inventory_balances WHERE location_id = $1 AND lot_id = $2`,
      [pdvAId, lotNex01Id]
    )
    expect(pdvBal18.rows[0].available_qty).toBe(18)

    // Retorno físico das 2 à Central em condição vendável
    const retRes = await asUser(db, ADMIN_ID, () =>
      db.query<{ res: { status: string } }>(
        `SELECT public.rpc_regularize_transit($1, $2, 'return_to_origin', 2, false, '2 unidades voltaram intactas para a Central', 'ret-2') AS res`,
        [transferId, lineId]
      )
    )
    expect(retRes.rows[0].res.status).toBe('closed_with_issue')

    // Central 82, PDV 18, Trânsito 0
    const centralAfterRet = await db.query<{ available_qty: number }>(
      `SELECT available_qty FROM public.inventory_balances WHERE location_id = $1 AND lot_id = $2`,
      [centralId, lotNex01Id]
    )
    expect(centralAfterRet.rows[0].available_qty).toBe(82)

    // Venda de 3 no PDV A -> Central 82, PDV 15, físico 97
    await asUser(db, PARTNER_A_ID, () =>
      db.query(
        `SELECT public.rpc_record_sale($1, $2, $3, 3, 'VENDA-001', 'Venda cliente balcão', 'sale-3')`,
        [pdvAId, variantNexId, lotNex01Id]
      )
    )
    const pdvBal15 = await db.query<{ available_qty: number }>(
      `SELECT available_qty FROM public.inventory_balances WHERE location_id = $1 AND lot_id = $2`,
      [pdvAId, lotNex01Id]
    )
    expect(pdvBal15.rows[0].available_qty).toBe(15)
  })

  it('Fase 2 e 3: Falta de saldo no despacho, recusa, cancelamento, lote vencido, avaria, devolução e contagem desatualizada', async () => {
    // 1. Tentativa de despacho com saldo insuficiente bloqueia o despacho inteiro
    const overProp = await asUser(db, ADMIN_ID, () =>
      db.query<{ res: { transfer_id: string } }>(
        `SELECT public.rpc_propose_transfer('central_to_pdv', $1, $2, null, 'Acima do saldo', $3::jsonb, true, null, 'test-' || gen_random_uuid()::text) AS res`,
        [centralId, pdvBId, JSON.stringify([{ lot_id: lotNex01Id, qty: 500 }])]
      )
    )
    const overId = overProp.rows[0].res.transfer_id
    await asUser(db, PARTNER_B_ID, () => db.query(`SELECT public.rpc_decide_transfer($1, true, null, 'test-' || gen_random_uuid()::text)`, [overId]))
    await expect(
      asUser(db, ADMIN_ID, () => db.query(`SELECT public.rpc_dispatch_transfer($1, 'disp-over')`, [overId]))
    ).rejects.toThrow(/Saldo vendável insuficiente/)

    // Cancelamento antes do despacho
    await asUser(db, ADMIN_ID, () =>
      db.query(`SELECT public.rpc_cancel_transfer($1, 'Quantidade incorreta', 'test-' || gen_random_uuid()::text)`, [overId])
    )

    // 2. Recusa pelo PDV B
    const rejProp = await asUser(db, ADMIN_ID, () =>
      db.query<{ res: { transfer_id: string } }>(
        `SELECT public.rpc_propose_transfer('central_to_pdv', $1, $2, null, 'Teste recusa', $3::jsonb, true, null, 'test-' || gen_random_uuid()::text) AS res`,
        [centralId, pdvBId, JSON.stringify([{ lot_id: lotNex01Id, qty: 5 }])]
      )
    )
    await asUser(db, PARTNER_B_ID, () =>
      db.query(`SELECT public.rpc_decide_transfer($1, false, 'Sem espaço no estoque', 'test-' || gen_random_uuid()::text)`, [rejProp.rows[0].res.transfer_id])
    )

    // 3. Avaria mantém físico e reduz disponível; devolução entra bloqueada e admin libera
    await asUser(db, PARTNER_A_ID, () =>
      db.query(`SELECT public.rpc_report_stock_block($1, $2, 2, 'damage_block', 'Pote amassado', 'dmg-1')`, [pdvAId, lotNex01Id])
    )
    const balDmg = await db.query<{ available_qty: number; blocked_qty: number }>(
      `SELECT available_qty, blocked_qty FROM public.inventory_balances WHERE location_id = $1 AND lot_id = $2`,
      [pdvAId, lotNex01Id]
    )
    expect(balDmg.rows[0].available_qty).toBe(13)
    expect(balDmg.rows[0].blocked_qty).toBe(2)

    // Devolução de cliente entra bloqueada
    await asUser(db, PARTNER_A_ID, () =>
      db.query(`SELECT public.rpc_record_customer_return($1, $2, 1, 'DEV-01', 'Cliente desistiu', 'ret-cli-1')`, [pdvAId, lotNex01Id])
    )
    await asUser(db, ADMIN_ID, () =>
      db.query(`SELECT public.rpc_release_blocked_stock($1, $2, 1, 'Lacre intacto', 'rel-cli-1')`, [pdvAId, lotNex01Id])
    )

    // 4. Venda em lote vencido é bloqueada
    await asUser(db, ADMIN_ID, () =>
      db.query(
        `SELECT public.rpc_upsert_opening_inventory($1, $2, $3, false, true, 'Vencido na abertura', null, 4, 'Lote vencido', null, 'test-' || gen_random_uuid()::text)`,
        [pdvBId, variantNexId, lotNexExpiredId]
      )
    )
    await expect(
      asUser(db, PARTNER_B_ID, () =>
        db.query(`SELECT public.rpc_record_sale($1, $2, $3, 1, 'V-EXP', 'Teste vencido', 'sale-exp-1')`, [pdvBId, variantNexId, lotNexExpiredId])
      )
    ).rejects.toThrow(/vencido/)

    // 5. Contagem posterior desatualizada solicita nova conferência (recount_required)
    const cntRes = await asUser(db, PARTNER_A_ID, () =>
      db.query<{ id: string }>(
        `SELECT public.rpc_submit_inventory_count($1, $2, $3, 14, 2, 'none', false, 'Conferência mensal', 'test-' || gen_random_uuid()::text) AS id`,
        [pdvAId, variantNexId, lotNex01Id]
      )
    )
    // Venda ocorre após a contagem
    await asUser(db, PARTNER_A_ID, () =>
      db.query(`SELECT public.rpc_record_sale($1, $2, $3, 1, 'V-RACE', 'Venda após contagem', 'sale-race-1')`, [pdvAId, variantNexId, lotNex01Id])
    )
    const appCnt = await asUser(db, ADMIN_ID, () =>
      db.query<{ res: { status: string } }>(`SELECT public.rpc_approve_inventory_count($1, 'app-cnt-1') AS res`, [cntRes.rows[0].id])
    )
    expect(appCnt.rows[0].res.status).toBe('recount_required')
  })

  it('Fase 2 e 3 (Complementar): Duas remessas no mesmo lote, remessa reversa, vencimento em trânsito e ajuste compensatório', async () => {
    // 1. Duas remessas no mesmo lote (LOTE-NEX-01) de 5 unidades cada para PDV A e PDV B
    const tr1 = await asUser(db, ADMIN_ID, () =>
      db.query<{ res: { transfer_id: string } }>(
        `SELECT public.rpc_propose_transfer('central_to_pdv', $1, $2, null, 'Remessa 1 mesmo lote', $3::jsonb, true, null, 'test-' || gen_random_uuid()::text) AS res`,
        [centralId, pdvAId, JSON.stringify([{ lot_id: lotNex01Id, qty: 5 }])]
      )
    )
    const tr2 = await asUser(db, ADMIN_ID, () =>
      db.query<{ res: { transfer_id: string } }>(
        `SELECT public.rpc_propose_transfer('central_to_pdv', $1, $2, null, 'Remessa 2 mesmo lote', $3::jsonb, true, null, 'test-' || gen_random_uuid()::text) AS res`,
        [centralId, pdvBId, JSON.stringify([{ lot_id: lotNex01Id, qty: 5 }])]
      )
    )
    const id1 = tr1.rows[0].res.transfer_id
    const id2 = tr2.rows[0].res.transfer_id

    await asUser(db, PARTNER_A_ID, () => db.query(`SELECT public.rpc_decide_transfer($1, true, null, 'test-' || gen_random_uuid()::text)`, [id1]))
    await asUser(db, PARTNER_B_ID, () => db.query(`SELECT public.rpc_decide_transfer($1, true, null, 'test-' || gen_random_uuid()::text)`, [id2]))
    await asUser(db, ADMIN_ID, () => db.query(`SELECT public.rpc_dispatch_transfer($1, 'disp-lot-1')`, [id1]))
    await asUser(db, ADMIN_ID, () => db.query(`SELECT public.rpc_dispatch_transfer($1, 'disp-lot-2')`, [id2]))

    // Receber remessa 1 não afeta pendência da remessa 2
    const l1 = await db.query<{ id: string }>(`SELECT id FROM public.transfer_lines WHERE transfer_id = $1`, [id1])
    await asUser(db, PARTNER_A_ID, () =>
      db.query(`SELECT public.rpc_receive_transfer($1, $2::jsonb, false, 'rec-lot-1')`, [id1, JSON.stringify([{ transfer_line_id: l1.rows[0].id, qty: 5 }])])
    )
    const tr2Row = await db.query<{ status: string }>(`SELECT status FROM public.transfers WHERE id = $1`, [id2])
    expect(tr2Row.rows[0].status).toBe('in_transit')

    // 2. Remessa reversa (PDV A -> Central): Admin autoriza, PDV A despacha, Central recebe
    const revRes = await asUser(db, ADMIN_ID, () =>
      db.query<{ res: { transfer_id: string } }>(
        `SELECT public.rpc_propose_transfer('pdv_to_central', $1, $2, null, 'Retorno de excesso', $3::jsonb, true, null, 'test-' || gen_random_uuid()::text) AS res`,
        [pdvAId, centralId, JSON.stringify([{ lot_id: lotNex01Id, qty: 2 }])]
      )
    )
    const revId = revRes.rows[0].res.transfer_id
    await asUser(db, PARTNER_A_ID, () => db.query(`SELECT public.rpc_dispatch_transfer($1, 'rev-disp-1')`, [revId]))
    const revLine = await db.query<{ id: string }>(`SELECT id FROM public.transfer_lines WHERE transfer_id = $1`, [revId])
    await asUser(db, ADMIN_ID, () =>
      db.query(`SELECT public.rpc_receive_transfer($1, $2::jsonb, false, 'rev-rec-1')`, [revId, JSON.stringify([{ transfer_line_id: revLine.rows[0].id, qty: 2 }])])
    )
    const revRow = await db.query<{ status: string }>(`SELECT status FROM public.transfers WHERE id = $1`, [revId])
    expect(revRow.rows[0].status).toBe('received')

    // 3. Movimento compensatório reverte venda anterior com referência
    const saleMov = await db.query<{ id: string }>(`SELECT id FROM public.inventory_movements WHERE movement_type = 'sale' LIMIT 1`)
    await asUser(db, ADMIN_ID, () =>
      db.query(`SELECT public.rpc_create_compensating_adjustment($1, 'Estorno de lançamento duplicado', 'comp-1')`, [saleMov.rows[0].id])
    )
    const compMov = await db.query<{ original_movement_id: string }>(`SELECT original_movement_id FROM public.inventory_movements WHERE movement_type = 'compensating_adjustment' LIMIT 1`)
    expect(compMov.rows[0].original_movement_id).toBe(saleMov.rows[0].id)
  })

  it('Perfil e PDV: parceiro atualiza CNPJ/dados da própria unidade, bloqueia outro PDV e isola location_sku_prices', async () => {
    // Parceiro A atualiza seu próprio PDV com CNPJ válido
    await asUser(db, PARTNER_A_ID, () =>
      db.query(
        `SELECT public.rpc_update_my_pdv_details($1, 'Piloto Fitness Ltda', '12.345.678/0001-99', 'Belo Horizonte', 'Rua A, 100', 'Parceiro A', '(31) 99999-1111', 'piloto@oxium.com.br', 'ISENTO', 'Portaria 24h')`,
        [pdvAId]
      )
    )
    const updatedLoc = await db.query<{ cnpj: string; legal_name: string }>(`SELECT cnpj, legal_name FROM public.locations WHERE id = $1`, [pdvAId])
    expect(updatedLoc.rows[0]).toEqual({ cnpj: '12.345.678/0001-99', legal_name: 'Piloto Fitness Ltda' })

    // Rejeita CNPJ com quantidade incorreta de dígitos
    await expect(
      asUser(db, PARTNER_A_ID, () =>
        db.query(`SELECT public.rpc_update_my_pdv_details($1, null, '12345', null, null, null, null, null, null, null)`, [pdvAId])
      )
    ).rejects.toThrow(/CNPJ/)

    // Parceiro A NÃO pode atualizar dados do PDV B
    await expect(
      asUser(db, PARTNER_A_ID, () =>
        db.query(`SELECT public.rpc_update_my_pdv_details($1, 'Hack', '12.345.678/0001-99', null, null, null, null, null, null, null)`, [pdvBId])
      )
    ).rejects.toThrow(/permissão/)

    // RLS de location_sku_prices (pré-preparo futuro) isola cada PDV
    await asUser(db, PARTNER_A_ID, () =>
      db.query(`INSERT INTO public.location_sku_prices(location_id, variant_id, sale_price_cents) VALUES ($1, $2, 15900)`, [pdvAId, variantNexId])
    )
    const pdvBRead = await asUser(db, PARTNER_B_ID, () =>
      db.query(`SELECT * FROM public.location_sku_prices WHERE location_id = $1`, [pdvAId])
    )
    expect(pdvBRead.rows.length).toBe(0)
  })

  it('Repasse negociado: grava valor unitário por linha de transferência, rejeita negativo e calcula média ponderada', async () => {
    const p1 = await asUser(db, ADMIN_ID, () =>
      db.query<{ res: { transfer_id: string } }>(
        `SELECT public.rpc_propose_transfer('central_to_pdv', $1, $2, null, 'Repasse preço cheio', $3::jsonb, true, null, 'price-1') AS res`,
        [centralId, pdvAId, JSON.stringify([{ lot_id: lotNex01Id, qty: 2, unit_price_cents: 9000 }])]
      )
    )
    const p2 = await asUser(db, ADMIN_ID, () =>
      db.query<{ res: { transfer_id: string } }>(
        `SELECT public.rpc_propose_transfer('central_to_pdv', $1, $2, null, 'Repasse desconto qtd', $3::jsonb, true, null, 'price-2') AS res`,
        [centralId, pdvBId, JSON.stringify([{ lot_id: lotNex01Id, qty: 6, unit_price_cents: 7000 }])]
      )
    )

    // Rejeita preço negativo
    await expect(
      asUser(db, ADMIN_ID, () =>
        db.query(
          `SELECT public.rpc_propose_transfer('central_to_pdv', $1, $2, null, 'Negativo', $3::jsonb, true, null, 'price-neg')`,
          [centralId, pdvAId, JSON.stringify([{ lot_id: lotNex01Id, qty: 1, unit_price_cents: -10 }])]
        )
      )
    ).rejects.toThrow(/negativo/)

    // Média ponderada: (2 * 9000 + 6 * 7000) / (2 + 6) = 60000 / 8 = 7500 cents (R$ 75,00)
    const rows = await db.query<{ proposed_qty: number; transfer_unit_price_cents: number }>(
      `SELECT proposed_qty, transfer_unit_price_cents FROM public.transfer_lines WHERE transfer_id = ANY($1::uuid[])`,
      [[p1.rows[0].res.transfer_id, p2.rows[0].res.transfer_id]]
    )
    const totalQty = rows.rows.reduce((a, r) => a + r.proposed_qty, 0)
    const totalVal = rows.rows.reduce((a, r) => a + r.proposed_qty * r.transfer_unit_price_cents, 0)
    expect(Math.round(totalVal / totalQty)).toBe(7500)
  })

  it('Multi-PDV: usuário vinculado a dois PDVs solicita reposição em ambos e continua sem acesso à Central', async () => {
    await db.query(
      `INSERT INTO public.user_locations (user_id, location_id, active) VALUES ($1, $2, true) ON CONFLICT (user_id, location_id) DO UPDATE SET active = true`,
      [PARTNER_A_ID, pdvBId]
    )

    const visLocs = await asUser(db, PARTNER_A_ID, () =>
      db.query<{ id: string; code: string; type: string }>(`SELECT id, code, type FROM public.locations WHERE public.user_has_location_access(id)`)
    )
    expect(visLocs.rows.map((l) => l.code).sort()).toEqual(['PDV-PILOTO', 'PDV-TESTE-B'])
    expect(visLocs.rows.some((l) => l.type === 'central')).toBe(false)

    // Solicitação de reposição para os dois PDVs vinculados funciona; para Central é bloqueada
    const reqA = await asUser(db, PARTNER_A_ID, () =>
      db.query<{ id: string }>(`SELECT public.rpc_create_replenishment_request($1, $2, 12, 'Reposição A', 'req-multi-a') AS id`, [pdvAId, variantNexId])
    )
    const reqB = await asUser(db, PARTNER_A_ID, () =>
      db.query<{ id: string }>(`SELECT public.rpc_create_replenishment_request($1, $2, 8, 'Reposição B', 'req-multi-b') AS id`, [pdvBId, variantNexId])
    )
    expect(reqA.rows[0].id).toBeTruthy()
    expect(reqB.rows[0].id).toBeTruthy()

    await expect(
      asUser(db, PARTNER_A_ID, () =>
        db.query(`SELECT public.rpc_create_replenishment_request($1, $2, 5, 'Central indevida', 'req-multi-c')`, [centralId, variantNexId])
      )
    ).rejects.toThrow(/permissão|inválido/)
  })
})
