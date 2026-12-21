'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { requireAdminSession, requireSession } from '@/lib/supabase/auth'
import type { ActionResult } from './catalog'

export async function createReplenishmentRequestAction(formData: FormData): Promise<ActionResult> {
  try {
    await requireSession()
    const supabase = await createClient()

    const pdvLocationId = String(formData.get('pdvLocationId') ?? '')
    const variantId = String(formData.get('variantId') ?? '')
    const requestedQty = Math.floor(Number(formData.get('requestedQty') ?? 0))
    const notes = String(formData.get('notes') ?? '').trim() || null

    const { error } = await supabase.rpc('rpc_create_replenishment_request', {
      p_idempotency_key: String(formData.get('idempotencyKey') ?? ''),
      p_pdv_location_id: pdvLocationId,
      p_variant_id: variantId,
      p_requested_qty: requestedQty,
      p_notes: notes,
    })

    if (error) return { ok: false, error: error.message }
    revalidatePath('/pdv/transferencias')
    revalidatePath('/admin/transferencias')
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao solicitar reposição.' }
  }
}

export async function respondReplenishmentAction(
  requestId: string,
  status: 'approved' | 'rejected',
  adminResponse: string,
  idempotencyKey: string
): Promise<ActionResult> {
  try {
    await requireAdminSession()
    const supabase = await createClient()

    const { error } = await supabase.rpc('rpc_respond_replenishment_request', {
      p_idempotency_key: idempotencyKey,
      p_request_id: requestId,
      p_status: status,
      p_admin_response: adminResponse,
    })

    if (error) return { ok: false, error: error.message }
    revalidatePath('/admin/transferencias')
    revalidatePath('/pdv/transferencias')
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao responder solicitação.' }
  }
}

export async function proposeTransferAction(formData: FormData): Promise<ActionResult> {
  try {
    await requireAdminSession()
    const supabase = await createClient()

    const direction = String(formData.get('direction') ?? 'central_to_pdv')
    const fromLocationId = String(formData.get('fromLocationId') ?? '')
    const toLocationId = String(formData.get('toLocationId') ?? '')
    const reqIdRaw = String(formData.get('replenishmentRequestId') ?? '').trim()
    const replenishmentRequestId = reqIdRaw === '' ? null : reqIdRaw
    const transferIdRaw = String(formData.get('transferId') ?? '').trim()
    const transferId = transferIdRaw === '' ? null : transferIdRaw
    const notes = String(formData.get('notes') ?? '').trim() || null
    const submit = formData.get('submit') !== 'false'
    const linesJson = String(formData.get('linesJson') ?? '[]')
    const lines = JSON.parse(linesJson)

    const { data, error } = await supabase.rpc('rpc_propose_transfer', {
      p_idempotency_key: String(formData.get('idempotencyKey') ?? ''),
      p_direction: direction,
      p_from_location_id: fromLocationId,
      p_to_location_id: toLocationId,
      p_replenishment_request_id: replenishmentRequestId,
      p_notes: notes,
      p_lines: lines,
      p_submit: submit,
      p_transfer_id: transferId,
    })

    if (error) return { ok: false, error: error.message }
    revalidatePath('/admin/transferencias')
    revalidatePath('/pdv/transferencias')
    return { ok: true, data }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao propor transferência.' }
  }
}

export async function decideTransferAction(
  transferId: string,
  accept: boolean,
  reason: string | null,
  idempotencyKey: string
): Promise<ActionResult> {
  try {
    await requireSession()
    const supabase = await createClient()

    const { data, error } = await supabase.rpc('rpc_decide_transfer', {
      p_idempotency_key: idempotencyKey,
      p_transfer_id: transferId,
      p_accept: accept,
      p_reason: reason,
    })

    if (error) return { ok: false, error: error.message }
    revalidatePath('/pdv/transferencias')
    revalidatePath('/admin/transferencias')
    return { ok: true, data }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao decidir proposta.' }
  }
}

export async function cancelTransferAction(transferId: string, reason: string, idempotencyKey: string): Promise<ActionResult> {
  try {
    await requireAdminSession()
    const supabase = await createClient()

    const { data, error } = await supabase.rpc('rpc_cancel_transfer', {
      p_idempotency_key: idempotencyKey,
      p_transfer_id: transferId,
      p_reason: reason,
    })

    if (error) return { ok: false, error: error.message }
    revalidatePath('/admin/transferencias')
    revalidatePath('/pdv/transferencias')
    return { ok: true, data }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao cancelar transferência.' }
  }
}

export async function dispatchTransferAction(transferId: string, idempotencyKey: string): Promise<ActionResult> {
  try {
    await requireSession()
    const supabase = await createClient()

    const { data, error } = await supabase.rpc('rpc_dispatch_transfer', {
      p_transfer_id: transferId,
      p_idempotency_key: idempotencyKey,
    })

    if (error) return { ok: false, error: error.message }
    revalidatePath('/admin/transferencias')
    revalidatePath('/pdv/transferencias')
    revalidatePath('/admin')
    revalidatePath('/pdv')
    return { ok: true, data }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao despachar transferência.' }
  }
}

export async function receiveTransferAction(
  transferId: string,
  items: Array<{ transfer_line_id: string; qty: number }>,
  allowExpiredBlocked: boolean,
  idempotencyKey: string
): Promise<ActionResult> {
  try {
    await requireSession()
    const supabase = await createClient()

    const { data, error } = await supabase.rpc('rpc_receive_transfer', {
      p_transfer_id: transferId,
      p_items: items,
      p_allow_expired_blocked: allowExpiredBlocked,
      p_idempotency_key: idempotencyKey,
    })

    if (error) return { ok: false, error: error.message }
    revalidatePath('/pdv/transferencias')
    revalidatePath('/admin/transferencias')
    revalidatePath('/pdv')
    revalidatePath('/admin')
    return { ok: true, data }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao confirmar recebimento.' }
  }
}

export async function reportTransferDivergenceAction(formData: FormData): Promise<ActionResult> {
  try {
    await requireSession()
    const supabase = await createClient()

    const transferId = String(formData.get('transferId') ?? '')
    const lineRaw = String(formData.get('transferLineId') ?? '').trim()
    const transferLineId = lineRaw === '' ? null : lineRaw
    const divergenceType = String(formData.get('divergenceType') ?? 'shortage')
    const reportedQty = Math.max(0, Math.floor(Number(formData.get('reportedQty') ?? 0)))
    const reason = String(formData.get('reason') ?? '').trim()

    const { error } = await supabase.rpc('rpc_report_transfer_divergence', {
      p_idempotency_key: String(formData.get('idempotencyKey') ?? ''),
      p_transfer_id: transferId,
      p_transfer_line_id: transferLineId,
      p_divergence_type: divergenceType,
      p_reported_qty: reportedQty,
      p_reason: reason,
    })

    if (error) return { ok: false, error: error.message }
    revalidatePath('/pdv/transferencias')
    revalidatePath('/admin/transferencias')
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao relatar divergência.' }
  }
}

export async function resolveTransferDivergenceAction(
  divergenceId: string,
  resolutionNotes: string,
  idempotencyKey: string
): Promise<ActionResult> {
  try {
    await requireAdminSession()
    const supabase = await createClient()

    const { error } = await supabase.rpc('rpc_resolve_transfer_divergence', {
      p_idempotency_key: idempotencyKey,
      p_divergence_id: divergenceId,
      p_resolution_notes: resolutionNotes,
    })

    if (error) return { ok: false, error: error.message }
    revalidatePath('/admin/transferencias')
    revalidatePath('/pdv/transferencias')
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao resolver divergência.' }
  }
}

export async function regularizeTransitAction(formData: FormData): Promise<ActionResult> {
  try {
    await requireAdminSession()
    const supabase = await createClient()

    const transferId = String(formData.get('transferId') ?? '')
    const transferLineId = String(formData.get('transferLineId') ?? '')
    const action = String(formData.get('action') ?? 'return_to_origin')
    const qty = Math.floor(Number(formData.get('qty') ?? 0))
    const asBlocked = formData.get('asBlocked') === 'true'
    const reason = String(formData.get('reason') ?? '').trim()
    const idempotencyKey = String(formData.get('idempotencyKey') ?? '')

    const { data, error } = await supabase.rpc('rpc_regularize_transit', {
      p_transfer_id: transferId,
      p_transfer_line_id: transferLineId,
      p_action: action,
      p_qty: qty,
      p_as_blocked: asBlocked,
      p_reason: reason,
      p_idempotency_key: idempotencyKey,
    })

    if (error) return { ok: false, error: error.message }
    revalidatePath('/admin/transferencias')
    revalidatePath('/pdv/transferencias')
    revalidatePath('/admin')
    return { ok: true, data }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao regularizar trânsito.' }
  }
}
