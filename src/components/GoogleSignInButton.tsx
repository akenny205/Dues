'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Script from 'next/script'

// Minimal typings for the bits of Google Identity Services we use.
// https://developers.google.com/identity/gsi/web/reference/js-reference
type GoogleCredentialResponse = { credential: string }
type GoogleAccountsId = {
  initialize: (config: {
    client_id: string
    callback: (response: GoogleCredentialResponse) => void
    nonce?: string
    ux_mode?: 'popup' | 'redirect'
    use_fedcm_for_button?: boolean
  }) => void
  renderButton: (
    parent: HTMLElement,
    options: {
      type?: 'standard' | 'icon'
      theme?: 'outline' | 'filled_blue' | 'filled_black'
      size?: 'large' | 'medium' | 'small'
      text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin'
      shape?: 'rectangular' | 'pill' | 'circle' | 'square'
      logo_alignment?: 'left' | 'center'
      width?: number
    }
  ) => void
}
declare global {
  interface Window {
    google?: { accounts: { id: GoogleAccountsId } }
  }
}

const GOOGLE_CLIENT_ID = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID

function randomNonce(): string {
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Google's own "Continue with Google" button (Google Identity Services).
 *
 * Unlike the Supabase OAuth redirect, Google's account chooser here names
 * this site (localhost / trackmydues.com) instead of the Supabase project
 * URL. Google hands back an ID token, which the caller exchanges for a
 * Supabase session with supabase.auth.signInWithIdToken.
 *
 * Nonce: Google gets the SHA-256 hash (it ends up in the token's `nonce`
 * claim); the caller gets the raw value to pass to Supabase, which hashes it
 * and checks they match, so a captured token can't be replayed.
 */
export default function GoogleSignInButton({
  disabled,
  onCredential,
  onUnavailable,
}: {
  disabled?: boolean
  onCredential: (idToken: string, rawNonce: string) => void
  onUnavailable?: (message: string) => void
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const rawNonceRef = useRef<string>('')
  // Google keeps whichever callback it was initialized with, so route it
  // through a ref to always reach the latest handler.
  const onCredentialRef = useRef(onCredential)
  const [scriptReady, setScriptReady] = useState(false)

  useEffect(() => {
    onCredentialRef.current = onCredential
  }, [onCredential])

  const render = useCallback(async () => {
    const container = containerRef.current
    const gsi = window.google?.accounts.id
    if (!container || !gsi || !GOOGLE_CLIENT_ID) return

    const rawNonce = randomNonce()
    rawNonceRef.current = rawNonce
    const hashedNonce = await sha256Hex(rawNonce)

    gsi.initialize({
      client_id: GOOGLE_CLIENT_ID,
      nonce: hashedNonce,
      ux_mode: 'popup',
      use_fedcm_for_button: true,
      callback: ({ credential }) => {
        onCredentialRef.current(credential, rawNonceRef.current)
      },
    })

    // Always the white outline style: closest to the app's bordered
    // btn-secondary look, in both light and dark mode.
    // Google only accepts a pixel width, capped at 400.
    const width = Math.max(200, Math.min(400, Math.floor(container.clientWidth)))
    container.innerHTML = ''
    gsi.renderButton(container, {
      type: 'standard',
      theme: 'outline',
      size: 'large',
      text: 'continue_with',
      shape: 'rectangular',
      logo_alignment: 'center',
      width,
    })
  }, [])

  useEffect(() => {
    if (scriptReady) render()
  }, [scriptReady, render])

  useEffect(() => {
    if (!GOOGLE_CLIENT_ID) {
      console.error('NEXT_PUBLIC_GOOGLE_CLIENT_ID is not set; Google sign-in is unavailable.')
      onUnavailable?.('Google sign-in is not configured.')
    }
  }, [onUnavailable])

  if (!GOOGLE_CLIENT_ID) return null

  return (
    <>
      <Script
        src="https://accounts.google.com/gsi/client"
        strategy="afterInteractive"
        onReady={() => setScriptReady(true)}
        onError={() => onUnavailable?.('Could not load Google sign-in. Check your connection and try again.')}
      />
      <div
        aria-busy={disabled || undefined}
        className="flex justify-center transition-opacity"
        style={{
          minHeight: 44,
          opacity: disabled ? 0.5 : 1,
          // Google renders its button in an iframe we can't disable, so block
          // clicks on the wrapper while a sign-in is in flight.
          pointerEvents: disabled ? 'none' : undefined,
        }}
      >
        <div ref={containerRef} className="w-full flex justify-center" />
      </div>
    </>
  )
}
