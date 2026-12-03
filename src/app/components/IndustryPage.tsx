/**
 * Industry page (v-industry-pages): /gold-shop-software-cambodia,
 * /fuel-gas-sales-cambodia and their /km/… versions.
 *
 * Rendered twice from the same data (marketing/industryPages.ts):
 *   - at build time into static HTML (scripts/prerender.mjs), so search
 *     engines and AI crawlers that don't run JavaScript read the page;
 *   - in the browser, where App.tsx renders it over that HTML.
 * So nothing here may touch window/document while rendering — only in
 * effects and click handlers.
 */
import { useEffect } from 'react';
import {
  ArrowRight, Building2, Calculator, ChevronDown, Coins, FileText, Fuel, Gauge, Languages,
  Package, Phone, QrCode, Receipt, Scale, Send, Smartphone, Store, Tag, TrendingUp, Users,
} from 'lucide-react';
import {
  INDUSTRY_PAGES, PHONES, UI, industryHead, industryPath,
  type IconKey, type IndustryPageData, type MLang,
} from '../marketing/industryPages';
import { setPageSeo } from '../utils/pageSeo';
import { MOBILE_SITE, isPhoneOnProductionSite } from '../utils/mobileSite';

const ICONS: Record<IconKey, typeof Scale> = {
  trend: TrendingUp, scale: Scale, tag: Tag, receipt: Receipt, box: Package, calc: Calculator,
  users: Users, globe: Languages, fuel: Fuel, coins: Coins, gauge: Gauge, qr: QrCode,
  store: Store, phone: Smartphone,
};

const TELEGRAM = 'https://t.me/smrthrms';

function Container({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <div className={`mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 ${className}`}>{children}</div>;
}

/** Phones go to the mobile app; computers open this site's sign-in screen. */
function signIn(e: React.MouseEvent) {
  e.preventDefault();
  if (isPhoneOnProductionSite()) { window.location.assign(MOBILE_SITE); return; }
  void import('../api/telegramAuth').then(m => { m.leaveOpenLogin(); window.location.assign('/'); });
}

export function IndustryPage({ page, lang }: { page: IndustryPageData; lang: MLang }) {
  const t = (m: Record<MLang, string>) => m[lang];
  const other: MLang = lang === 'km' ? 'en' : 'km';
  const Hero = ICONS[page.icon];
  const siblings = INDUSTRY_PAGES.filter(p => p.slug !== page.slug);

  // The browser's copy of the head tags the build wrote into the HTML —
  // also covers the case where the SPA shell was served instead.
  useEffect(() => {
    const h = industryHead(page, lang);
    setPageSeo({
      title: h.title, description: h.description, path: h.path,
      lang: h.htmlLang, ogLocale: h.ogLocale, alternates: h.alternates, jsonLd: h.jsonLd,
    });
    window.scrollTo(0, 0);
  }, [page, lang]);

  return (
    <div lang={lang} className="min-h-screen bg-white text-slate-900 antialiased">
      <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/90 backdrop-blur">
        <Container className="flex h-16 items-center justify-between gap-3">
          <a href="/" className="flex min-w-0 items-center gap-2.5">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-blue-600 text-white">
              <Building2 className="h-5 w-5" />
            </span>
            <span className="truncate text-base font-semibold tracking-tight">Smart HRMS</span>
          </a>
          <nav className="flex shrink-0 items-center gap-2">
            <a href={industryPath(page.slug, other)} hrefLang={other}
               className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50">
              <Languages className="h-3.5 w-3.5" />
              <span className="sm:hidden">{t(UI.otherLangShort)}</span>
              <span className="hidden sm:inline">{t(UI.otherLang)}</span>
            </a>
            <a href="/" onClick={signIn}
               className="rounded-md bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700">
              {t(UI.signIn)}
            </a>
          </nav>
        </Container>
      </header>

      <main>
        {/* Hero */}
        <section className="border-b border-slate-200 bg-gradient-to-b from-blue-50/60 to-white py-14 sm:py-20">
          <Container>
            <div className="max-w-3xl">
              <p className="inline-flex items-center gap-2 rounded-full border border-blue-200 bg-white px-3 py-1 text-xs font-medium text-blue-700">
                <Hero className="h-3.5 w-3.5" />
                {t(page.eyebrow)}
              </p>
              <h1 className="mt-4 text-3xl font-bold leading-tight tracking-tight text-slate-900 sm:text-5xl">
                {t(page.h1)}
              </h1>
              <p className="mt-5 text-base leading-relaxed text-slate-600 sm:text-lg">{t(page.lede)}</p>
              <div className="mt-8 flex flex-wrap gap-3">
                <a href={TELEGRAM} target="_blank" rel="noopener noreferrer"
                   className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-5 py-3 text-sm font-semibold text-white hover:bg-blue-700">
                  <Send className="h-4 w-4" /> {t(UI.telegram)}
                </a>
                {PHONES.map(p => (
                  <a key={p.tel} href={p.tel}
                     className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-5 py-3 text-sm font-semibold text-slate-800 hover:bg-slate-50">
                    <Phone className="h-4 w-4" /> {t(UI.call)} {p.display}
                  </a>
                ))}
              </div>
            </div>
          </Container>
        </section>

        {/* What it does */}
        <section className="py-14 sm:py-16">
          <Container>
            <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">{t(UI.features)}</h2>
            <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {page.features.map(f => {
                const Icon = ICONS[f.icon];
                return (
                  <div key={f.title.en} className="rounded-xl border border-slate-200 bg-white p-5">
                    <span className="grid h-10 w-10 place-items-center rounded-lg bg-blue-50 text-blue-600">
                      <Icon className="h-5 w-5" />
                    </span>
                    <h3 className="mt-4 text-base font-semibold text-slate-900">{t(f.title)}</h3>
                    <p className="mt-2 text-sm leading-relaxed text-slate-600">{t(f.body)}</p>
                  </div>
                );
              })}
            </div>
          </Container>
        </section>

        {/* How it works */}
        <section className="border-y border-slate-200 bg-slate-50 py-14 sm:py-16">
          <Container>
            <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">{t(UI.steps)}</h2>
            <ol className="mt-8 grid gap-4 sm:grid-cols-3">
              {page.steps.map((s, i) => (
                <li key={s.title.en} className="rounded-xl border border-slate-200 bg-white p-5">
                  <span className="grid h-8 w-8 place-items-center rounded-full bg-blue-600 text-sm font-bold text-white">{i + 1}</span>
                  <h3 className="mt-4 text-base font-semibold">{t(s.title)}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600">{t(s.body)}</p>
                </li>
              ))}
            </ol>
          </Container>
        </section>

        {/* Questions — <details> so the answers are in the HTML and open without JavaScript. */}
        <section className="py-14 sm:py-16">
          <Container>
            <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">{t(UI.faq)}</h2>
            <div className="mt-8 divide-y divide-slate-200 rounded-xl border border-slate-200">
              {page.faq.map(f => (
                <details key={f.q.en} className="group px-5 py-4">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-base font-medium text-slate-900">
                    {t(f.q)}
                    <ChevronDown className="h-4 w-4 shrink-0 text-slate-400 transition-transform group-open:rotate-180" />
                  </summary>
                  <p className="mt-3 text-sm leading-relaxed text-slate-600">{t(f.a)}</p>
                </details>
              ))}
            </div>
          </Container>
        </section>

        {/* Contact */}
        <section className="pb-16">
          <Container>
            <div className="rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-700 px-6 py-10 text-white sm:px-10">
              <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">{t(UI.ctaTitle)}</h2>
              <p className="mt-3 max-w-2xl text-blue-100">{t(UI.ctaBody)}</p>
              <div className="mt-6 flex flex-wrap gap-3">
                <a href={TELEGRAM} target="_blank" rel="noopener noreferrer"
                   className="inline-flex items-center gap-2 rounded-lg bg-white px-5 py-3 text-sm font-semibold text-blue-700 hover:bg-blue-50">
                  <Send className="h-4 w-4" /> @smrthrms
                </a>
                {PHONES.map(p => (
                  <a key={p.tel} href={p.tel}
                     className="inline-flex items-center gap-2 rounded-lg border border-white/40 px-5 py-3 text-sm font-semibold text-white hover:bg-white/10">
                    <Phone className="h-4 w-4" /> {p.display}
                  </a>
                ))}
                <a href="/requirement-survey"
                   className="inline-flex items-center gap-2 rounded-lg border border-white/40 px-5 py-3 text-sm font-semibold text-white hover:bg-white/10">
                  <FileText className="h-4 w-4" /> {t(UI.ctaForm)}
                </a>
              </div>
            </div>
          </Container>
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-slate-50 py-10">
        <Container className="grid gap-8 sm:grid-cols-3">
          <div>
            <p className="text-base font-semibold text-slate-900">Smart HRMS</p>
            <p className="mt-1 text-xs font-medium text-slate-500">HR-Share 360°</p>
            <p className="mt-3 max-w-xs text-sm text-slate-600">{t(UI.tagline)}</p>
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">{t(UI.alsoFor)}</p>
            <ul className="mt-3 space-y-2 text-sm">
              {siblings.map(p => (
                <li key={p.slug}>
                  <a href={industryPath(p.slug, lang)} className="inline-flex items-center gap-1.5 text-slate-600 hover:text-blue-600">
                    <ArrowRight className="h-3.5 w-3.5" /> {t(p.name)}
                  </a>
                </li>
              ))}
              <li>
                <a href={lang === 'km' ? '/km/cambodia' : '/cambodia'} hrefLang={lang}
                   className="inline-flex items-center gap-1.5 text-slate-600 hover:text-blue-600">
                  <ArrowRight className="h-3.5 w-3.5" /> {t(UI.labourGuide)}
                </a>
              </li>
              <li>
                <a href="/" className="inline-flex items-center gap-1.5 text-slate-600 hover:text-blue-600">
                  <ArrowRight className="h-3.5 w-3.5" /> {t(UI.home)}
                </a>
              </li>
            </ul>
          </div>
          <div className="space-y-2 text-sm text-slate-600">
            <a href={TELEGRAM} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 hover:text-blue-600">
              <Send className="h-3.5 w-3.5" /> @smrthrms
            </a>
            {PHONES.map(p => (
              <a key={p.tel} href={p.tel} className="flex items-center gap-2 hover:text-blue-600">
                <Phone className="h-3.5 w-3.5" /> {p.display}
              </a>
            ))}
            <p>Phnom Penh, Cambodia</p>
          </div>
        </Container>
        <Container>
          <p className="mt-8 text-xs text-slate-400">© {new Date().getFullYear()} HR-Share 360°.</p>
        </Container>
      </footer>
    </div>
  );
}
