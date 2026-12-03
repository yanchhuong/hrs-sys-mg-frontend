/**
 * Standalone Cambodia labour-law learning page (V170+).
 *
 * The four Cambodia-specific sections previously lived inside the
 * main landing page. They're still the SEO / education backbone but
 * the marketing page benefits from a shorter, tighter enterprise
 * pitch, so we route them out to /cambodia and link from the top nav.
 *
 * <p>The section components themselves are imported verbatim from
 * {@code LandingPage.tsx} — no code duplication. Only the page
 * chrome (header + footer + intro) lives here.</p>
 *
 * v-cambodia-prerender (2026-12-03) — /cambodia (English) and
 * /km/cambodia (Khmer) are written to static HTML at build time
 * (scripts/prerender.mjs), like the industry pages. Before this the
 * served HTML was the homepage's, canonical "/", so search engines
 * took the guide for a copy of the homepage and AI crawlers never saw
 * it. {@link CambodiaGuide} is the render both share, so nothing in it
 * may touch window/document while rendering — only in effects and
 * click handlers.
 *
 * Language: /km/cambodia is Khmer, always. /cambodia keeps the
 * visitor's saved choice (English, Khmer or Chinese), as before; a
 * crawler has none, so it reads English there.
 */
import { useEffect } from 'react';
import { Button } from './ui/button';
import { useI18n } from '../i18n/I18nContext';
import { setPageSeo } from '../utils/pageSeo';
import { SITE } from '../marketing/industryPages';
import { Building2, ArrowLeft, Languages } from 'lucide-react';
import {
  Lang, CambodiaSection, WorkingRule, BenefitFormulas, BenefitCalculatorsShowcase,
} from './LandingPage';

/** Same Container tokens as LandingPage — kept local so this page can
 *  render without dragging every helper out of LandingPage as an export. */
function Container({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <div className={`mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 ${className}`}>{children}</div>;
}

const LABEL = {
  back:    { en: 'Back to home',       km: 'ត្រឡប់ទៅទំព័រដើម',      zh: '返回首页' },
  title:   { en: 'Cambodia — Labour Law Guide',
             km: 'កម្ពុជា — ការណែនាំច្បាប់ការងារ',
             zh: '柬埔寨 — 劳动法指南' },
  lede:    { en: 'How the platform mirrors Cambodian NSSF, Tax on Salary, Seniority Indemnity, and Annual Leave rules — with worked examples and live calculators.',
             km: 'របៀបដែលវេទិកានេះឆ្លុះបញ្ចាំងច្បាប់ ប.ស.ស ពន្ធលើប្រាក់ខែ សំណងអតីតភាព និងច្បាប់ឈប់សម្រាកប្រចាំឆ្នាំរបស់កម្ពុជា — ជាមួយឧទាហរណ៍ដំណើរការ និងម៉ាស៊ីនគណនាផ្ទាល់។',
             zh: '平台如何映射柬埔寨的 NSSF、薪资税、工龄补偿和年假规则 — 附有可运行示例和实时计算器。' },
} as const;

/** The languages with their own URL. Chinese has none: it is shown on
 *  /cambodia to someone who picked it. */
export type GuideUrlLang = 'en' | 'km';

export function cambodiaPath(lang: GuideUrlLang): string {
  return lang === 'km' ? '/km/cambodia' : '/cambodia';
}

/** null = not this page. Otherwise urlLang is the language the URL fixes
 *  ('km'), or null when the visitor's saved choice decides. */
export function cambodiaRoute(pathname: string): { urlLang: GuideUrlLang | null } | null {
  if (/^\/km\/cambodia\/?$/.test(pathname)) return { urlLang: 'km' };
  if (pathname === '/cambodia' || pathname.startsWith('/cambodia/')) return { urlLang: null };
  return null;
}

/** Head tags for one URL — used in the browser and by the build-time
 *  prerender, so both write the same tags. */
export function cambodiaHead(lang: GuideUrlLang) {
  const path = cambodiaPath(lang);
  const url = SITE + path;
  const title = `${LABEL.title[lang]} | Smart HRMS`;
  const description = LABEL.lede[lang];
  return {
    title, description, path, url,
    htmlLang: lang,
    ogLocale: lang === 'km' ? 'km_KH' : 'en_US',
    alternates: [
      { hreflang: 'km', href: SITE + cambodiaPath('km') },
      { hreflang: 'en', href: SITE + cambodiaPath('en') },
      { hreflang: 'x-default', href: SITE + cambodiaPath('en') },
    ],
    jsonLd: {
      '@context': 'https://schema.org',
      '@graph': [{
        '@type': 'WebPage',
        '@id': url + '#webpage',
        url,
        name: title,
        description,
        inLanguage: lang,
        isPartOf: { '@id': SITE + '/#website' },
        publisher: { '@id': SITE + '/#organization' },
      }],
    },
  };
}

/** The page itself, for a given language. Pure: safe to render at build time. */
export function CambodiaGuide({ lang, onToggleLang }: { lang: Lang; onToggleLang?: () => void }) {
  const t = (m: { en: string; km: string; zh: string }) => m[lang] ?? m.en;
  return (
    <div lang={lang} className="landing-typography min-h-screen bg-white text-slate-900 antialiased">
      {/* Lightweight header — mirrors the LandingNav design but strips
          out the Sign In / Get Started CTAs. This page is read-only
          content; the primary action is "go back to the marketing page". */}
      <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/85 backdrop-blur supports-[backdrop-filter]:bg-white/70">
        <Container className="flex h-16 items-center justify-between">
          <a href="/" className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-blue-600 text-white">
              <Building2 className="h-5 w-5" />
            </span>
            <span className="text-base font-semibold tracking-tight">Smart HRMS</span>
          </a>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onToggleLang}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
              aria-label="Toggle language"
            >
              <Languages className="h-3.5 w-3.5" />
              {lang === 'en' ? 'ខ្មែរ' : lang === 'km' ? '中文' : 'EN'}
            </button>
            <Button variant="ghost" size="sm" asChild>
              <a href="/"><ArrowLeft className="h-3.5 w-3.5 mr-1.5" /> {t(LABEL.back)}</a>
            </Button>
          </div>
        </Container>
      </header>

      {/* Page intro — sets context before the deep-dive sections start. */}
      <section className="border-b border-slate-200 bg-gradient-to-b from-blue-50/40 to-white py-14">
        <Container className="text-center">
          <h1 className="mx-auto max-w-3xl text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
            {t(LABEL.title)}
          </h1>
          <p className="mx-auto mt-4 max-w-2xl text-base leading-relaxed text-slate-600">
            {t(LABEL.lede)}
          </p>
        </Container>
      </section>

      {/* Reuse the existing section components verbatim — the copy,
          formulas, calculators, and per-section i18n stay in one
          source (LandingPage.tsx's T tree) so this page never falls
          out of sync. */}
      <CambodiaSection lang={lang} />
      <WorkingRule lang={lang} />
      <BenefitFormulas lang={lang} />
      <BenefitCalculatorsShowcase lang={lang} />

      {/* Bottom back-to-home strip — a soft CTA to bring visitors back
          to the marketing funnel after they've scrolled through. */}
      <section className="border-t border-slate-200 bg-slate-50 py-12">
        <Container className="text-center">
          <Button asChild size="lg" variant="outline">
            <a href="/"><ArrowLeft className="h-4 w-4 mr-2" /> {t(LABEL.back)}</a>
          </Button>
        </Container>
      </section>
    </div>
  );
}

export function CambodiaLearnPage({ urlLang = null }: { urlLang?: GuideUrlLang | null }) {
  const i18n = useI18n();
  const saved: Lang = (['en', 'km', 'zh'] as const).includes(i18n.lang as Lang)
    ? (i18n.lang as Lang)
    : 'en';
  const lang: Lang = urlLang ?? saved;

  useEffect(() => {
    // Scroll to top on mount — landing-page anchor state shouldn't
    // leak across the full-page navigation.
    window.scrollTo(0, 0);
  }, []);

  // EN → ខ្មែរ → 中文 → EN, as before. The choice is saved; Khmer has
  // its own URL, so moving to or away from it opens that page.
  const toggleLang = () => {
    const next: Lang = lang === 'en' ? 'km' : lang === 'km' ? 'zh' : 'en';
    i18n.setLang(next);
    const target = cambodiaPath(next === 'km' ? 'km' : 'en');
    if (window.location.pathname.replace(/\/$/, '') !== target) window.location.assign(target);
  };

  // The browser's copy of the head tags the build wrote into the HTML —
  // also covers a visitor whose saved language differs from the URL's.
  useEffect(() => {
    const h = cambodiaHead(lang === 'km' ? 'km' : 'en');
    setPageSeo({
      title: lang === 'zh' ? `${LABEL.title.zh} | Smart HRMS` : h.title,
      description: lang === 'zh' ? LABEL.lede.zh : h.description,
      path: h.path,
      lang, ogLocale: h.ogLocale, alternates: h.alternates, jsonLd: h.jsonLd,
    });
  }, [lang]);

  return <CambodiaGuide lang={lang} onToggleLang={toggleLang} />;
}
