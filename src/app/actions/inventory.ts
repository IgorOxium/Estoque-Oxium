'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { requireAdminSession, requireSession } from '@/lib/supabase/auth'
import type { ActionResult } from './catalog'

export async function upsertOpeningInventoryAction(formData: FormData): Promise<ActionResult> {
  try {
    await requireSession()
    const supabase = await createClient()

    const locationId = String(formData.get('locationId') ?? '')
    const variantId = String(formData.get('variantId') ?? '')
    const lotIdRaw = String(formData.get('lotId') ?? '').trim()
    const lotId = lotIdRaw === '' ? null : lotIdRaw
    const isUnidentifiedLot = formData.get('isUnidentifiedLot') === 'true'
    const isBlocked = formData.get('isBlocked') === 'true'
    const blockReason = String(formData.get('blockReason') ?? '').trim() || null
    const estRaw = String(formData.get('estimatedQty') ?? '').trim()
    const estimatedQty = estRaw === '' ? null : Math.max(0, Math.floor(Number(estRaw)))
    const cntRaw = String(formData.get('countedQty') ?? '').trim()
    const countedQty = cntRaw === '' ? null : Math.max(0, Math.floor(Number(cntRaw)))
    const notes = String(formData.get('notes') ?? '').trim() || null

    const { error } = await supabase.rpc('rpc_upsert_opening_inventory', {
      p_idempotency_key: String(formData.get('idempotencyKey') ?? ''),
      p_opening_id: String(formData.get('openingId') ?? '').trim() || null,
      p_location_id: locationId,
      p_variant_id: variantId,
      p_lot_id: lotId,
      p_is_unidentified_lot: isUnidentifiedLot,
      p_is_blocked: isBlocked,
      p_block_reason: blockReason,
      p_estimated_qty: estimatedQty,
      p_counted_qty: countedQty,
      p_notes: notes,
    })

    if (error) return { ok: false, error: error.message }
    revalidatePath('/admin/inventario')
    revalidatePath('/admin')
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao salvar abertura.' }
  }
}

export async function approveOpeningInventoryAction(openingId: string, idempotencyKey: string): Promise<ActionResult> {
  try {
    await requireAdminSession()
    const supabase = await createClient()

    const { data, error } = await supabase.rpc('rpc_approve_opening_inventory', {
      p_opening_id: openingId,
      p_idempotency_key: idempotencyKey,
    })

    if (error) return { ok: false, error: error.message }
    revalidatePath('/admin/inventario')
    revalidatePath('/admin')
    return { ok: true, data }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao aprovar abertura.' }
  }
}

export async function regularizeOpeningLotAction(formData: FormData): Promise<ActionResult> {
  try {
    await requireAdminSession()
    const supabase = await createClient()

    const openingId = String(formData.get('openingId') ?? '')
    const lotId = String(formData.get('lotId') ?? '')
    const isBlocked = formData.get('isBlocked') === 'true'
    const blockReason = String(formData.get('blockReason') ?? '').trim() || null

    const { error } = await supabase.rpc('rpc_regularize_opening_lot', {
      p_idempotency_key: String(formData.get('idempotencyKey') ?? ''),
      p_opening_id: openingId,
      p_lot_id: lotId,
      p_is_blocked: isBlocked,
      p_block_reason: blockReason,
    })

    if (error) return { ok: false, error: error.message }
    revalidatePath('/admin/inventario')
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao regularizar lote.' }
  }
}

export async function centralEntryAction(formData: FormData): Promise<ActionResult> {
  try {
    await requireAdminSession()
    const supabase = await createClient()

    const variantId = String(formData.get('variantId') ?? '')
    const lotCode = String(formData.get('lotCode') ?? '').trim().toUpperCase()
    const expirationDate = String(formData.get('expirationDate') ?? '')
    const qty = Math.floor(Number(formData.get('qty') ?? 0))
    const referenceCode = String(formData.get('referenceCode') ?? '').trim()
    const notes = String(formData.get('notes') ?? '').trim()
    const idempotencyKey = String(formData.get('idempotencyKey') ?? '')

    const { data, error } = await supabase.rpc('rpc_central_entry', {
      p_variant_id: variantId,
      p_lot_code: lotCode,
      p_expiration_date: expirationDate,
      p_qty: qty,
      p_reference_code: referenceCode,
      p_notes: notes,
      p_idempotency_key: idempotencyKey,
    })

    if (error) return { ok: false, error: error.message }
    revalidatePath('/admin')
    revalidatePath('/admin/inventario')
    revalidatePath('/admin/cadastros')
    return { ok: true, data }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao registrar entrada na Central.' }
  }
}

export async function recordSaleAction(formData: FormData): Promise<ActionResult> {
  try {
    await requireSession()
    const supabase = await createClient()

    const locationId = String(formData.get('locationId') ?? '')
    const variantId = String(formData.get('variantId') ?? '')
    const lotId = String(formData.get('lotId') ?? '')
    const qty = Math.floor(Number(formData.get('qty') ?? 0))
    const referenceCode = String(formData.get('referenceCode') ?? '').trim()
    const notes = String(formData.get('notes') ?? '').trim()
    const idempotencyKey = String(formData.get('idempotencyKey') ?? '')

    const { data, error } = await supabase.rpc('rpc_record_sale', {
      p_location_id: locationId,
      p_variant_id: variantId,
      p_lot_id: lotId,
      p_qty: qty,
      p_reference_code: referenceCode,
      p_notes: notes,
      p_idempotency_key: idempotencyKey,
    })

    if (error) return { ok: false, error: error.message }
    revalidatePath('/pdv')
    revalidatePath('/pdv/operacoes')
    revalidatePath('/admin/operacoes')
    revalidatePath('/pdv/historico')
    revalidatePath('/admin')
    return { ok: true, data }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao registrar venda.' }
  }
}

export async function reportStockBlockAction(formData: FormData): Promise<ActionResult> {
  try {
    await requireSession()
    const supabase = await createClient()

    const locationId = String(formData.get('locationId') ?? '')
    const lotId = String(formData.get('lotId') ?? '')
    const qty = Math.floor(Number(formData.get('qty') ?? 0))
    const blockType = String(formData.get('blockType') ?? 'damage_block')
    const reason = String(formData.get('reason') ?? '').trim()
    const idempotencyKey = String(formData.get('idempotencyKey') ?? '')

    const { data, error } = await supabase.rpc('rpc_report_stock_block', {
      p_location_id: locationId,
      p_lot_id: lotId,
      p_qty: qty,
      p_block_type: blockType,
      p_reason: reason,
      p_idempotency_key: idempotencyKey,
    })

    if (error) return { ok: false, error: error.message }
    revalidatePath('/pdv')
    revalidatePath('/pdv/operacoes')
    revalidatePath('/admin/operacoes')
    revalidatePath('/admin')
    return { ok: true, data }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao registrar ocorrência.' }
  }
}

export async function physicalWriteoffAction(formData: FormData): Promise<ActionResult> {
  try {
    await requireSession()
    const supabase = await createClient()

    const locationId = String(formData.get('locationId') ?? '')
    const lotId = String(formData.get('lotId') ?? '')
    const qty = Math.floor(Number(formData.get('qty') ?? 0))
    const fromBlocked = formData.get('fromBlocked') === 'true'
    const reason = String(formData.get('reason') ?? '').trim()
    const idempotencyKey = String(formData.get('idempotencyKey') ?? '')

    const { data, error } = await supabase.rpc('rpc_physical_writeoff', {
      p_location_id: locationId,
      p_lot_id: lotId,
      p_qty: qty,
      p_from_blocked: fromBlocked,
      p_reason: reason,
      p_idempotency_key: idempotencyKey,
    })

    if (error) return { ok: false, error: error.message }
    revalidatePath('/pdv')
    revalidatePath('/pdv/operacoes')
    revalidatePath('/admin/operacoes')
    revalidatePath('/admin')
    return { ok: true, data }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao registrar baixa física.' }
  }
}

export async function recordCustomerReturnAction(formData: FormData): Promise<ActionResult> {
  try {
    await requireSession()
    const supabase = await createClient()

    const locationId = String(formData.get('locationId') ?? '')
    const lotId = String(formData.get('lotId') ?? '')
    const qty = Math.floor(Number(formData.get('qty') ?? 0))
    const referenceCode = String(formData.get('referenceCode') ?? '').trim()
    const reason = String(formData.get('reason') ?? '').trim()
    const idempotencyKey = String(formData.get('idempotencyKey') ?? '')

    const { data, error } = await supabase.rpc('rpc_record_customer_return', {
      p_location_id: locationId,
      p_lot_id: lotId,
      p_qty: qty,
      p_reference_code: referenceCode,
      p_reason: reason,
      p_idempotency_key: idempotencyKey,
    })

    if (error) return { ok: false, error: error.message }
    revalidatePath('/pdv')
    revalidatePath('/pdv/operacoes')
    revalidatePath('/admin/operacoes')
    revalidatePath('/admin')
    return { ok: true, data }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao registrar devolução.' }
  }
}

export async function releaseBlockedStockAction(formData: FormData): Promise<ActionResult> {
  try {
    await requireAdminSession()
    const supabase = await createClient()

    const locationId = String(formData.get('locationId') ?? '')
    const lotId = String(formData.get('lotId') ?? '')
    const qty = Math.floor(Number(formData.get('qty') ?? 0))
    const reason = String(formData.get('reason') ?? '').trim()
    const idempotencyKey = String(formData.get('idempotencyKey') ?? '')

    const { data, error } = await supabase.rpc('rpc_release_blocked_stock', {
      p_location_id: locationId,
      p_lot_id: lotId,
      p_qty: qty,
      p_reason: reason,
      p_idempotency_key: idempotencyKey,
    })

    if (error) return { ok: false, error: error.message }
    revalidatePath('/admin')
    revalidatePath('/admin/inventario')
    return { ok: true, data }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao liberar estoque bloqueado.' }
  }
}

export async function submitInventoryCountAction(formData: FormData): Promise<ActionResult> {
  try {
    await requireSession()
    const supabase = await createClient()

    const locationId = String(formData.get('locationId') ?? '')
    const variantId = String(formData.get('variantId') ?? '')
    const lotIdRaw = String(formData.get('lotId') ?? '').trim()
    const lotId = lotIdRaw === '' ? null : lotIdRaw
    const countedAvailable = Math.max(0, Math.floor(Number(formData.get('countedAvailable') ?? 0)))
    const countedBlocked = Math.max(0, Math.floor(Number(formData.get('countedBlocked') ?? 0)))
    const exceptionType = String(formData.get('exceptionType') ?? 'none')
    const isUnidentifiedLot = exceptionType === 'unidentified_lot'
    const reason = String(formData.get('reason') ?? '').trim() || null

    const { error } = await supabase.rpc('rpc_submit_inventory_count', {
      p_idempotency_key: String(formData.get('idempotencyKey') ?? ''),
      p_location_id: locationId,
      p_variant_id: variantId,
      p_lot_id: lotId,
      p_counted_available_qty: countedAvailable,
      p_counted_blocked_qty: countedBlocked,
      p_exception_type: exceptionType,
      p_is_unidentified_lot: isUnidentifiedLot,
      p_reason: reason,
    })

    if (error) return { ok: false, error: error.message }
    revalidatePath('/admin/inventario')
    revalidatePath('/pdv/operacoes')
    revalidatePath('/admin/operacoes')
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao enviar contagem.' }
  }
}

export async function approveInventoryCountAction(countId: string, idempotencyKey: string): Promise<ActionResult> {
  try {
    await requireAdminSession()
    const supabase = await createClient()

    const { data, error } = await supabase.rpc('rpc_approve_inventory_count', {
      p_count_id: countId,
      p_idempotency_key: idempotencyKey,
    })

    if (error) return { ok: false, error: error.message }
    const res = data as { ok?: boolean; status?: string; message?: string }
    revalidatePath('/admin/inventario')
    revalidatePath('/admin')
    if (res?.status === 'recount_required') {
      return { ok: false, error: res.message ?? 'Recontagem necessária.' }
    }
    return { ok: true, data }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao aprovar contagem.' }
  }
}

export async function createCompensatingAdjustmentAction(formData: FormData): Promise<ActionResult> {
  try {
    await requireAdminSession()
    const supabase = await createClient()

    const originalMovementId = String(formData.get('originalMovementId') ?? '')
    const reason = String(formData.get('reason') ?? '').trim()
    const idempotencyKey = String(formData.get('idempotencyKey') ?? '')

    const { data, error } = await supabase.rpc('rpc_create_compensating_adjustment', {
      p_original_movement_id: originalMovementId,
      p_reason: reason,
      p_idempotency_key: idempotencyKey,
    })

    if (error) return { ok: false, error: error.message }
    revalidatePath('/admin')
    revalidatePath('/admin/inventario')
    return { ok: true, data }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao lançar compensação.' }
  }
}
