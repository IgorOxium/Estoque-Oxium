'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { requireSession } from '@/lib/supabase/auth'
import type { ActionResult } from './catalog'

export async function updateOwnProfileAction(formData: FormData): Promise<ActionResult> {
  try {
    const ctx = await requireSession()
    const admin = createAdminClient()

    const fullName = String(formData.get('fullName') ?? '').trim()
    const newEmail = String(formData.get('email') ?? '').trim().toLowerCase()

    if (!fullName) {
      return { ok: false, error: 'Nome completo é obrigatório.' }
    }

    if (!newEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail)) {
      return { ok: false, error: 'Informe um e-mail válido.' }
    }

    if (newEmail !== ctx.profile.email.toLowerCase()) {
      const { data: existing } = await admin
        .from('profiles')
        .select('id')
        .eq('email', newEmail)
        .neq('id', ctx.userId)
        .maybeSingle()

      if (existing) {
        return { ok: false, error: 'Este e-mail já está em uso por outra conta.' }
      }

      const { error: authErr } = await admin.auth.admin.updateUserById(ctx.userId, {
        email: newEmail,
        email_confirm: true,
        user_metadata: {
          ...(ctx.profile.username ? { username: ctx.profile.username } : {}),
          full_name: fullName,
        },
      })
      if (authErr) return { ok: false, error: authErr.message }
    } else {
      await admin.auth.admin.updateUserById(ctx.userId, {
        user_metadata: {
          ...(ctx.profile.username ? { username: ctx.profile.username } : {}),
          full_name: fullName,
        },
      })
    }

    const { error: profErr } = await admin
      .from('profiles')
      .update({ full_name: fullName, email: newEmail })
      .eq('id', ctx.userId)

    if (profErr) return { ok: false, error: profErr.message }

    revalidatePath('/pdv/perfil')
    revalidatePath('/admin/perfil')
    revalidatePath('/admin/usuarios')
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao atualizar perfil.' }
  }
}

export async function changeOwnPasswordAction(formData: FormData): Promise<ActionResult> {
  try {
    const ctx = await requireSession()
    const supabase = await createClient()
    const admin = createAdminClient()

    const currentPassword = String(formData.get('currentPassword') ?? '')
    const newPassword = String(formData.get('newPassword') ?? '')
    const confirmPassword = String(formData.get('confirmPassword') ?? '')

    if (!currentPassword || !newPassword || !confirmPassword) {
      return { ok: false, error: 'Preencha todos os campos de senha.' }
    }

    if (newPassword.length < 6) {
      return { ok: false, error: 'A nova senha deve ter no mínimo 6 caracteres.' }
    }

    if (newPassword !== confirmPassword) {
      return { ok: false, error: 'A confirmação de senha não confere.' }
    }

    // Confirma que o usuário conhece a senha atual (ou provisória)
    const { error: verifyErr } = await supabase.auth.signInWithPassword({
      email: ctx.profile.email,
      password: currentPassword,
    })

    if (verifyErr) {
      return { ok: false, error: 'Senha atual incorreta.' }
    }

    const { error: updAuthErr } = await admin.auth.admin.updateUserById(ctx.userId, {
      password: newPassword,
      user_metadata: {
        ...(ctx.profile.username ? { username: ctx.profile.username } : {}),
        full_name: ctx.profile.full_name,
        must_change_password: false,
      },
    })
    if (updAuthErr) return { ok: false, error: updAuthErr.message }

    const { error: profErr } = await admin
      .from('profiles')
      .update({
        must_change_password: false,
        password_updated_at: new Date().toISOString(),
      })
      .eq('id', ctx.userId)

    // Se a migration 202612180002 ainda não tiver sido aplicada, ignora erro de coluna ausente
    if (profErr && !profErr.message.includes('must_change_password') && !profErr.message.includes('password_updated_at')) {
      return { ok: false, error: profErr.message }
    }

    revalidatePath('/pdv')
    revalidatePath('/admin')
    revalidatePath('/pdv/perfil')
    revalidatePath('/admin/perfil')
    revalidatePath('/admin/usuarios')
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao alterar senha.' }
  }
}

export async function updateMyPdvDetailsAction(formData: FormData): Promise<ActionResult> {
  try {
    await requireSession()
    const supabase = await createClient()

    const locationId = String(formData.get('locationId') ?? '')
    const legalName = String(formData.get('legalName') ?? '').trim() || null
    const cnpj = String(formData.get('cnpj') ?? '').trim() || null
    const stateRegistration = String(formData.get('stateRegistration') ?? '').trim() || null
    const city = String(formData.get('city') ?? '').trim() || null
    const address = String(formData.get('address') ?? '').trim() || null
    const responsibleName = String(formData.get('responsibleName') ?? '').trim() || null
    const phone = String(formData.get('phone') ?? '').trim() || null
    const email = String(formData.get('email') ?? '').trim() || null
    const notes = String(formData.get('notes') ?? '').trim() || null

    if (!locationId) {
      return { ok: false, error: 'Unidade PDV não informada.' }
    }

    const { error } = await supabase.rpc('rpc_update_my_pdv_details', {
      p_location_id: locationId,
      p_legal_name: legalName,
      p_cnpj: cnpj,
      p_city: city,
      p_address: address,
      p_responsible_name: responsibleName,
      p_phone: phone,
      p_email: email,
      p_state_registration: stateRegistration,
      p_notes: notes,
    })

    if (error) return { ok: false, error: error.message }

    revalidatePath('/pdv/perfil')
    revalidatePath('/admin/locais')
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao atualizar dados do PDV.' }
  }
}
