'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getAppUrl } from '@/lib/supabase/env'
import { requireAdminSession } from '@/lib/supabase/auth'

export interface ActionResult<T = unknown> {
  ok: boolean
  error?: string
  data?: T
}

export async function createProductVariantAction(formData: FormData): Promise<ActionResult> {
  try {
    await requireAdminSession()
    const supabase = await createClient()

    const productName = String(formData.get('productName') ?? '').trim()
    const category = String(formData.get('category') ?? '').trim()
    const sku = String(formData.get('sku') ?? '').trim().toUpperCase()
    const flavor = String(formData.get('flavor') ?? '').trim()
    const presentation = String(formData.get('presentation') ?? '').trim()
    const unitCostBRL = Number(formData.get('unitCost') ?? 0)
    const refPriceBRL = Number(formData.get('referencePrice') ?? 0)
    const defaultMinQty = Number(formData.get('defaultMinQty') ?? 0)
    const maxRaw = String(formData.get('defaultMaxQty') ?? '').trim()
    const defaultMaxQty = maxRaw === '' ? null : Number(maxRaw)

    if (!productName || !category || !sku || !flavor || !presentation) {
      return { ok: false, error: 'Preencha todos os campos obrigatórios do produto e SKU.' }
    }

    const { data: existingProd } = await supabase
      .from('products')
      .select('id')
      .eq('name', productName)
      .eq('category', category)
      .maybeSingle()

    let productId = existingProd?.id
    if (!productId) {
      const { data: newProd, error: prodErr } = await supabase
        .from('products')
        .insert({ name: productName, category })
        .select('id')
        .single()
      if (prodErr) return { ok: false, error: prodErr.message }
      productId = newProd.id
    }

    const { data: variant, error: varErr } = await supabase
      .from('product_variants')
      .insert({
        product_id: productId,
        sku,
        flavor,
        presentation,
        reference_price_cents: Math.round(refPriceBRL * 100),
        default_min_qty: Math.max(0, Math.floor(defaultMinQty)),
        default_max_qty: defaultMaxQty !== null ? Math.floor(defaultMaxQty) : null,
      })
      .select('id')
      .single()

    if (varErr) return { ok: false, error: varErr.message }

    const { error: costErr } = await supabase.from('product_variant_costs').insert({
      variant_id: variant.id,
      unit_cost_cents: Math.max(0, Math.round(unitCostBRL * 100)),
    })

    if (costErr) return { ok: false, error: costErr.message }

    revalidatePath('/admin/cadastros')
    revalidatePath('/admin')
    return { ok: true, data: variant }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao cadastrar SKU.' }
  }
}

export async function updateVariantPricingAction(formData: FormData): Promise<ActionResult> {
  try {
    await requireAdminSession()
    const supabase = await createClient()

    const variantId = String(formData.get('variantId') ?? '')
    const unitCostBRL = Number(formData.get('unitCost') ?? 0)
    const refPriceBRL = Number(formData.get('referencePrice') ?? 0)
    const defaultMinQty = Math.max(0, Math.floor(Number(formData.get('defaultMinQty') ?? 0)))
    const maxRaw = String(formData.get('defaultMaxQty') ?? '').trim()
    const defaultMaxQty = maxRaw === '' ? null : Math.max(defaultMinQty, Math.floor(Number(maxRaw)))

    if (!variantId) {
      return { ok: false, error: 'SKU não informado.' }
    }

    const { error: varErr } = await supabase
      .from('product_variants')
      .update({
        reference_price_cents: Math.max(0, Math.round(refPriceBRL * 100)),
        default_min_qty: defaultMinQty,
        default_max_qty: defaultMaxQty,
      })
      .eq('id', variantId)

    if (varErr) return { ok: false, error: varErr.message }

    const { error: costErr } = await supabase
      .from('product_variant_costs')
      .upsert(
        {
          variant_id: variantId,
          unit_cost_cents: Math.max(0, Math.round(unitCostBRL * 100)),
        },
        { onConflict: 'variant_id' }
      )

    if (costErr) return { ok: false, error: costErr.message }

    revalidatePath('/admin/cadastros')
    revalidatePath('/admin')
    revalidatePath('/pdv')
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao atualizar valores do SKU.' }
  }
}

export async function toggleVariantActiveAction(variantId: string, active: boolean): Promise<ActionResult> {
  try {
    await requireAdminSession()
    const supabase = await createClient()

    if (!active) {
      const { error } = await supabase.rpc('rpc_deactivate_variant', { p_variant_id: variantId })
      if (error) return { ok: false, error: error.message }
    } else {
      const { error } = await supabase.from('product_variants').update({ active: true }).eq('id', variantId)
      if (error) return { ok: false, error: error.message }
    }

    revalidatePath('/admin/cadastros')
    revalidatePath('/admin')
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao alterar situação do SKU.' }
  }
}

export async function createLotAction(formData: FormData): Promise<ActionResult> {
  try {
    await requireAdminSession()
    const supabase = await createClient()

    const variantId = String(formData.get('variantId') ?? '')
    const lotCode = String(formData.get('lotCode') ?? '').trim().toUpperCase()
    const expirationDate = String(formData.get('expirationDate') ?? '')

    if (!variantId || !lotCode || !expirationDate) {
      return { ok: false, error: 'SKU, código do lote e validade são obrigatórios.' }
    }

    const { error } = await supabase.from('lots').insert({
      variant_id: variantId,
      lot_code: lotCode,
      expiration_date: expirationDate,
    })

    if (error) return { ok: false, error: error.message }

    revalidatePath('/admin/cadastros')
    revalidatePath('/admin/inventario')
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao cadastrar lote.' }
  }
}

export async function createLocationAction(formData: FormData): Promise<ActionResult> {
  try {
    await requireAdminSession()
    const supabase = await createClient()

    const code = String(formData.get('code') ?? '').trim().toUpperCase()
    const name = String(formData.get('name') ?? '').trim()
    const type = String(formData.get('type') ?? 'pdv') as 'central' | 'pdv'
    const city = String(formData.get('city') ?? '').trim() || null
    const address = String(formData.get('address') ?? '').trim() || null
    const responsibleName = String(formData.get('responsibleName') ?? '').trim() || null
    const phone = String(formData.get('phone') ?? '').trim() || null
    const email = String(formData.get('email') ?? '').trim() || null

    if (!code || !name) {
      return { ok: false, error: 'Código e nome do local são obrigatórios.' }
    }

    const { error } = await supabase.from('locations').insert({
      code,
      name,
      type,
      city,
      address,
      responsible_name: responsibleName,
      phone,
      email,
    })

    if (error) return { ok: false, error: error.message }

    revalidatePath('/admin/locais')
    revalidatePath('/admin')
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao cadastrar local.' }
  }
}

export async function toggleLocationActiveAction(locationId: string, active: boolean): Promise<ActionResult> {
  try {
    await requireAdminSession()
    const supabase = await createClient()

    if (!active) {
      const { error } = await supabase.rpc('rpc_deactivate_location', { p_location_id: locationId })
      if (error) return { ok: false, error: error.message }
    } else {
      const { error } = await supabase.from('locations').update({ active: true }).eq('id', locationId)
      if (error) return { ok: false, error: error.message }
    }

    revalidatePath('/admin/locais')
    revalidatePath('/admin')
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao alterar situação do local.' }
  }
}

export async function upsertThresholdAction(formData: FormData): Promise<ActionResult> {
  try {
    await requireAdminSession()
    const supabase = await createClient()

    const locationId = String(formData.get('locationId') ?? '')
    const variantId = String(formData.get('variantId') ?? '')
    const minQty = Math.max(0, Math.floor(Number(formData.get('minQty') ?? 0)))
    const maxRaw = String(formData.get('maxQty') ?? '').trim()
    const maxQty = maxRaw === '' ? null : Math.max(minQty, Math.floor(Number(maxRaw)))

    const { error } = await supabase.from('location_sku_thresholds').upsert(
      {
        location_id: locationId,
        variant_id: variantId,
        min_qty: minQty,
        max_qty: maxQty,
      },
      { onConflict: 'location_id,variant_id' }
    )

    if (error) return { ok: false, error: error.message }
    revalidatePath('/admin/locais')
    revalidatePath('/admin')
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao salvar mínimo/máximo.' }
  }
}

export async function inviteUserAction(formData: FormData): Promise<ActionResult> {
  try {
    await requireAdminSession()
    const admin = createAdminClient()

    const usernameRaw = String(formData.get('username') ?? '').trim().toLowerCase()
    const emailRaw = String(formData.get('email') ?? '').trim().toLowerCase()
    const fullName = String(formData.get('fullName') ?? '').trim()
    const role = String(formData.get('role') ?? 'pdv') as 'admin' | 'pdv'
    const locationId = String(formData.get('locationId') ?? '').trim()
    const tempPassword = String(formData.get('tempPassword') ?? '').trim()

    if (!fullName) {
      return { ok: false, error: 'Nome completo é obrigatório.' }
    }

    if (usernameRaw && !/^[a-z0-9._-]{3,40}$/.test(usernameRaw)) {
      return {
        ok: false,
        error: 'Usuário deve ter de 3 a 40 caracteres (apenas letras minúsculas, números, ponto, traço ou sublinhado).',
      }
    }

    if (!emailRaw && tempPassword.length < 6) {
      return { ok: false, error: 'Informe um e-mail para convite ou uma senha com no mínimo 6 caracteres.' }
    }

    if (!usernameRaw && !emailRaw) {
      return { ok: false, error: 'Informe ao menos um nome de usuário ou e-mail.' }
    }

    const email = emailRaw || `${usernameRaw}@login.oxium.local`
    const username = usernameRaw || null

    let userId: string | undefined

    if (tempPassword.length >= 6) {
      // Criação direta com senha provisória (suporta login apenas por usuário + senha)
      const { data, error } = await admin.auth.admin.createUser({
        email,
        password: tempPassword,
        email_confirm: true,
        user_metadata: { full_name: fullName, ...(username ? { username } : {}) },
      })
      if (error) return { ok: false, error: error.message }
      userId = data.user.id
    } else {
      // Convite por e-mail via Supabase Auth
      const appUrl = getAppUrl()
      const { data, error } = await admin.auth.admin.inviteUserByEmail(email, {
        redirectTo: `${appUrl}/auth/callback`,
        data: { full_name: fullName, ...(username ? { username } : {}) },
      })
      if (error) return { ok: false, error: error.message }
      userId = data.user.id
    }

    const baseProfile: {
      id: string | undefined
      email: string
      full_name: string
      role: 'admin' | 'pdv'
      active: boolean
      username?: string
    } = {
      id: userId,
      email,
      full_name: fullName,
      role,
      active: true,
    }

    let { error: profErr } = await admin
      .from('profiles')
      .upsert(username ? { ...baseProfile, username } : baseProfile)

    if (profErr && profErr.message.includes('username')) {
      const retry = await admin.from('profiles').upsert(baseProfile)
      profErr = retry.error
    }

    if (profErr) return { ok: false, error: profErr.message }

    if (role === 'pdv' && locationId) {
      const { error: linkErr } = await admin.from('user_locations').upsert(
        { user_id: userId, location_id: locationId, active: true },
        { onConflict: 'user_id,location_id' }
      )
      if (linkErr) return { ok: false, error: linkErr.message }
    }

    revalidatePath('/admin/usuarios')
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao criar usuário.' }
  }
}

export async function resetUserPasswordAction(
  userId: string,
  newPassword: string,
  mustChange = true
): Promise<ActionResult> {
  try {
    await requireAdminSession()
    if (!newPassword || newPassword.length < 6) {
      return { ok: false, error: 'A nova senha deve ter no mínimo 6 caracteres.' }
    }
    const admin = createAdminClient()
    const { data: existingUser } = await admin.auth.admin.getUserById(userId)
    const { error } = await admin.auth.admin.updateUserById(userId, {
      password: newPassword,
      user_metadata: {
        ...(existingUser?.user?.user_metadata ?? {}),
        must_change_password: mustChange,
      },
    })
    if (error) return { ok: false, error: error.message }

    const { error: profErr } = await admin
      .from('profiles')
      .update({
        must_change_password: mustChange,
        password_updated_at: new Date().toISOString(),
      })
      .eq('id', userId)

    if (profErr && !profErr.message.includes('must_change_password') && !profErr.message.includes('password_updated_at')) {
      return { ok: false, error: profErr.message }
    }

    revalidatePath('/admin/usuarios')
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao redefinir senha.' }
  }
}

export async function forcePasswordChangeAction(userId: string, mustChange: boolean): Promise<ActionResult> {
  try {
    await requireAdminSession()
    const admin = createAdminClient()
    const { data: existingUser } = await admin.auth.admin.getUserById(userId)
    const { error } = await admin.auth.admin.updateUserById(userId, {
      user_metadata: {
        ...(existingUser?.user?.user_metadata ?? {}),
        must_change_password: mustChange,
      },
    })
    if (error) return { ok: false, error: error.message }

    const { error: profErr } = await admin
      .from('profiles')
      .update({ must_change_password: mustChange })
      .eq('id', userId)

    if (profErr && !profErr.message.includes('must_change_password')) {
      return { ok: false, error: profErr.message }
    }

    revalidatePath('/admin/usuarios')
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao atualizar obrigatoriedade de troca de senha.' }
  }
}

export async function toggleUserActiveAction(userId: string, active: boolean): Promise<ActionResult> {
  try {
    await requireAdminSession()
    const supabase = await createClient()
    const { error } = await supabase.from('profiles').update({ active }).eq('id', userId)
    if (error) return { ok: false, error: error.message }
    revalidatePath('/admin/usuarios')
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao atualizar usuário.' }
  }
}

export async function assignUserLocationAction(formData: FormData): Promise<ActionResult> {
  try {
    await requireAdminSession()
    const supabase = await createClient()

    const userId = String(formData.get('userId') ?? '')
    const locationId = String(formData.get('locationId') ?? '')
    const active = String(formData.get('active') ?? 'true') === 'true'

    const { error } = await supabase.from('user_locations').upsert(
      { user_id: userId, location_id: locationId, active },
      { onConflict: 'user_id,location_id' }
    )

    if (error) return { ok: false, error: error.message }
    revalidatePath('/admin/usuarios')
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao vincular usuário ao PDV.' }
  }
}
