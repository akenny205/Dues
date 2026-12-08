'use client'

import { useState } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'

function rateLimitMessage(reason: string | null | undefined, retryAfterSeconds: number | null | undefined): string {
  const minutes = Math.max(1, Math.ceil((retryAfterSeconds ?? 3600) / 60))
  const wait = minutes === 1 ? 'about a minute' : `about ${minutes} minutes`
  if (reason === 'ip_limit') {
    return `Too many password reset requests from this network. Please try again in ${wait}.`
  }
  if (reason === 'email_limit') {
    return `You've requested 3 reset links in the past hour, which is the limit. Check your inbox and spam folder for the earlier emails, or try again in ${wait}.`
  }
  return 'Please enter a valid email address.'
}

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [message, setMessage] = useState<string>('')

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (isLoading) return

    if (!email.trim()) {
      setMessage('Please enter your email address')
      return
    }

    setIsLoading(true)
    setMessage('')

    try {
      // Per-person cap (3 per email, 10 per IP, per hour) so nobody can use
      // up Supabase's project-wide 30-emails-an-hour budget. See
      // supabase/migrations/20261208000001_password_reset_rate_limit.sql.
      const { data: slot, error: slotError } = await supabase.rpc('claim_password_reset_slot', {
        p_email: email.trim(),
      })
      if (slotError) {
        // Fail open: a missing/broken limiter shouldn't stop real resets.
        // Supabase's own project-wide limit still applies.
        console.error('Password reset rate-limit check failed:', slotError)
      } else if (slot && !slot.allowed) {
        setMessage(rateLimitMessage(slot.reason, slot.retry_after_seconds))
        return
      }

      // Supabase answers the same way whether or not the email has an
      // account, so showing its errors doesn't let anyone enumerate accounts.
      // An error here means the email really wasn't sent (SMTP misconfigured
      // or timing out, Supabase's own rate limit, network).
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: `${window.location.origin}/reset-password`,
      })
      if (error) {
        console.error('Password reset email failed:', error)
        setMessage(
          error.status === 429
            ? 'Too many reset emails have been sent recently. Please try again later.'
            : "We couldn't send the reset email right now. Please try again in a few minutes."
        )
        return
      }

      setSubmitted(true)
    } catch (err) {
      console.error('Password reset request failed:', err)
      setMessage("We couldn't send the reset email right now. Please try again in a few minutes.")
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <main className="min-h-screen flex items-center justify-center px-6 py-16">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <Link href="/" className="font-display text-3xl font-semibold tracking-tight">Dues</Link>
          <div className="mx-auto mt-3 h-px w-10" style={{ background: 'var(--accent)' }} />
        </div>

        <div className="card">
          <p className="eyebrow mb-1">Reset password</p>
          <h1 className="font-display text-2xl font-semibold mb-6">Forgot your password?</h1>

          {submitted ? (
            <div>
              <div className="mb-5 p-3 rounded-md text-sm font-medium border" style={{ background: 'var(--accent-soft)', color: 'var(--accent)', borderColor: 'var(--accent)' }}>
                If an account exists for {email.trim()}, we&apos;ve sent a link to reset your password. Check your inbox (and spam folder).
              </div>
              <div className="text-center">
                <Link href="/login" className="text-sm font-medium hover:underline" style={{ color: 'var(--text-muted)' }}>
                  Back to sign in
                </Link>
              </div>
            </div>
          ) : (
            <>
              <p className="text-sm mb-5" style={{ color: 'var(--text-muted)' }}>
                Enter the email associated with your account and we&apos;ll send you a link to reset your password.
              </p>

              {message && (
                <div className="mb-5 p-3 rounded-md text-sm font-medium border" style={{ background: 'var(--negative-soft)', color: 'var(--negative)', borderColor: 'var(--negative)' }}>
                  {message}
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label htmlFor="email" className="block text-sm font-medium mb-1">Email</label>
                  <input
                    id="email"
                    name="email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="field"
                    placeholder="you@example.com"
                    required
                    autoComplete="email"
                  />
                </div>

                <button
                  type="submit"
                  disabled={isLoading}
                  className="btn-primary w-full"
                >
                  {isLoading ? 'Sending…' : 'Send reset link'}
                </button>
              </form>

              <div className="mt-5 text-center">
                <Link href="/login" className="text-sm font-medium hover:underline" style={{ color: 'var(--text-muted)' }}>
                  Back to sign in
                </Link>
              </div>
            </>
          )}
        </div>
      </div>
    </main>
  )
}
