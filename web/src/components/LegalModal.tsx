import type { ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

const UPDATED = 'Last updated 2026-06-13 · ToS version 2026-06-13'

function Section({ heading, children }: { heading: string; children: ReactNode }) {
  return (
    <div>
      <h2 className="mb-1 mt-4 text-[13px] font-bold uppercase tracking-wide text-white">
        {heading}
      </h2>
      <div className="space-y-2">{children}</div>
    </div>
  )
}

const TOS: { title: string; body: ReactNode } = {
  title: 'Terms of Service',
  body: (
    <>
      <p>
        BlueHelm is a browser-based console for viewing and operating
        Bluesky (AT Protocol) accounts. By using it you agree to these
        terms. BlueHelm is not affiliated with, endorsed by, or operated by
        Bluesky PBC.
      </p>
      <Section heading="1. Eligibility & 18+">
        <p>
          You must be at least 18 years old to use the adult-oriented and
          automation features. By confirming you're 18+ you represent that
          this is true. The rest of the gallery may surface adult-labelled
          content from Bluesky; you view it at your own discretion.
        </p>
      </Section>
      <Section heading="2. Your accounts & actions">
        <p>
          You connect your own Bluesky accounts using credentials/sessions
          you provide. You authorize BlueHelm to act as those accounts for
          the actions you configure — posting, following, liking, reposting,
          and scheduled/automated equivalents. You are solely responsible for
          everything done through your accounts, and for complying with
          Bluesky's Terms and applicable law.
        </p>
      </Section>
      <Section heading="3. Automation & rate limits">
        <p>
          Automation (auto-follow, AI campaigns, scheduling) acts on your
          behalf. You are responsible for configuring it within Bluesky's
          rate limits and anti-spam rules. We may throttle, suspend, or
          remove access for abuse, spam, or activity that endangers the
          shared infrastructure.
        </p>
      </Section>
      <Section heading="4. No warranty">
        <p>
          BlueHelm is provided "as is", without warranty of any kind. It may
          change, break, or be discontinued at any time. To the maximum
          extent permitted by law we are not liable for any loss arising from
          your use, including lost data, missed posts, or account actions.
        </p>
      </Section>
      <Section heading="5. Changes">
        <p>
          We may update these terms. Material changes bump the ToS version
          and you'll be asked to re-agree. Continued use after a change means
          you accept it.
        </p>
      </Section>
      <Section heading="6. Contact">
        <p>Questions or account/data deletion: contact@bluehelm.app.</p>
      </Section>
    </>
  ),
}

const PRIVACY: { title: string; body: ReactNode } = {
  title: 'Privacy Policy',
  body: (
    <>
      <p>
        BlueHelm is built local-first. This explains the little we store and
        why.
      </p>
      <Section heading="Stays on your device">
        <p>
          Your connected Bluesky accounts and session tokens, cached posts
          and media references, watched profiles, automation configs, AI
          keys, and all settings live <strong>only in your browser</strong>{' '}
          (IndexedDB + localStorage). They are never uploaded to our servers.
          Clearing your browser storage erases them.
        </p>
      </Section>
      <Section heading="What we store server-side">
        <p>
          When you sign in, we store the minimum needed for access control
          and an 18+/terms audit trail, in a Cloudflare D1 database:
        </p>
        <ul className="ml-4 list-disc space-y-1">
          <li>
            Identity: the sign-in provider, its stable user id, and your
            email and/or Bluesky handle as returned by that provider.
          </li>
          <li>
            Consent records: the ToS version you agreed to, that you
            confirmed 18+, the timestamp, your IP address, and user-agent.
          </li>
          <li>Session tokens used to keep you signed in.</li>
        </ul>
      </Section>
      <Section heading="How it's used">
        <p>
          Only to authenticate you, gate the adult/automation features, and
          keep a record that you agreed to the terms and are 18+. We do not
          sell your data or use it for advertising. The site administrator
          can view registration and consent records for compliance.
        </p>
      </Section>
      <Section heading="Third parties">
        <p>
          Sign-in is handled by the provider you choose (Google, Yandex,
          Apple, or Bluesky). Content is fetched directly from Bluesky's
          public and authenticated APIs. We don't share your data with anyone
          else.
        </p>
      </Section>
      <Section heading="Deletion">
        <p>
          To delete your account and consent records, email
          contact@bluehelm.app. Local data is removed by clearing your
          browser storage or signing out.
        </p>
      </Section>
    </>
  ),
}

function Faq({ q, children }: { q: string; children: ReactNode }) {
  return (
    <div>
      <h2 className="mb-1 mt-4 text-base font-bold text-white sm:text-lg">{q}</h2>
      <p>{children}</p>
    </div>
  )
}

const FAQ: { title: string; body: ReactNode } = {
  title: 'FAQ',
  body: (
    <>
      <p>
        Everything you might want to know before signing in. Short version:
        it's a faster way to watch Bluesky, and your data stays on your device.
      </p>
      <Faq q="What is BlueHelm?">
        A gallery-first console for Bluesky. Instead of scrolling a timeline,
        you get an <strong>auto-updating tile gallery</strong> of posts and
        media with filters — text / image / video, SFW / NSFW, and per
        account. Content flows in to you instead of you hunting for it.
      </Faq>
      <Faq q="Where is my data stored?">
        Locally, in your browser (IndexedDB + localStorage): your Bluesky
        accounts and sessions, cached posts, automation configs, AI keys, and
        settings. <strong>None of it is uploaded to our servers.</strong>{' '}
        Clearing your browser storage erases it.
      </Faq>
      <Faq q="What do you store when I sign in?">
        Only your identity (which provider you used, plus your email and/or
        Bluesky handle) and a record that you agreed to the Terms and
        confirmed you're 18+. Nothing else — see the Privacy Policy.
      </Faq>
      <Faq q="Why sign in?">
        It unlocks automation and new features as they roll out. Browsing the
        gallery itself doesn't require an account.
      </Faq>
      <Faq q="Is BlueHelm affiliated with Bluesky?">
        No. It's an independent client for the AT Protocol / Bluesky network.
        Content is fetched directly from Bluesky's public and authenticated
        APIs.
      </Faq>
      <Faq q="Do I have to be 18+?">
        Yes for the adult-oriented and automation features. The gallery can
        also surface adult-labelled Bluesky content, which you view at your
        own discretion.
      </Faq>
      <Faq q="How does the automation work?">
        You configure auto-follow, AI campaigns, and scheduling; they act as
        your connected accounts within Bluesky's rate limits. You're
        responsible for what they do.
      </Faq>
    </>
  ),
}

/**
 * Renders the Terms, Privacy, or FAQ doc as a popup over the app when the
 * route is /tos, /privacy, or /faq (the URLs the OAuth consent screens +
 * the consent/sign-in modals link to). Closing returns to the app.
 */
export function LegalModal() {
  const loc = useLocation()
  const navigate = useNavigate()
  const which =
    loc.pathname === '/tos' || loc.pathname === '/terms'
      ? TOS
      : loc.pathname === '/privacy'
        ? PRIVACY
        : loc.pathname === '/faq'
          ? FAQ
          : null
  if (!which) return null

  const isFaq = which === FAQ

  const close = () => navigate('/')

  return (
    <div
      className="fixed inset-0 z-[90] flex items-start justify-center overflow-y-auto bg-black/75 p-4 sm:p-8"
      onClick={close}
    >
      <div
        className={`glass relative my-6 w-full p-6 text-sm sm:p-8 ${
          isFaq ? 'max-w-3xl' : 'max-w-2xl'
        }`}
        style={{
          background:
            'radial-gradient(720px 340px at 82% -22%, rgba(56,189,248,0.13), transparent 60%), linear-gradient(180deg,#0a1426,#0a1830)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={close}
          className="absolute right-3 top-3 px-2 text-lg text-ink-300 hover:text-white"
          title="close"
        >
          ✕
        </button>
        <h1 className="text-2xl font-bold text-white sm:text-3xl">
          {which.title}
        </h1>
        {isFaq ? (
          <div className="mb-3" />
        ) : (
          <p className="mb-3 text-[11px] text-ink-500">{UPDATED}</p>
        )}
        <div
          className={
            isFaq
              ? 'space-y-3 text-[16px] leading-relaxed text-ink-200 sm:text-[18px]'
              : 'space-y-3 text-[14px] leading-relaxed text-ink-300 sm:text-[15px]'
          }
        >
          {which.body}
        </div>
      </div>
    </div>
  )
}
