/**
 * Industry pages (v-industry-pages) — gold shops and fuel sellers.
 *
 * Each page is served at /<slug> (English) and /km/<slug> (Khmer). The
 * same data drives the page in the browser (IndustryPage.tsx) and the
 * static HTML written at build time (scripts/prerender.mjs), so what a
 * crawler reads is what a visitor sees.
 *
 * Every claim here must be something the product does today. Before
 * adding a line, check it in the code; leave out what is not built yet.
 */

export type MLang = 'en' | 'km';
type Tx = Record<MLang, string>;

export type IconKey =
  | 'trend' | 'scale' | 'tag' | 'receipt' | 'box' | 'calc' | 'users' | 'globe'
  | 'fuel' | 'coins' | 'gauge' | 'qr' | 'store' | 'phone';

export interface IndustryPageData {
  slug: string;
  icon: IconKey;
  /** Short name, used in links between pages. */
  name: Tx;
  title: Tx;
  description: Tx;
  eyebrow: Tx;
  h1: Tx;
  lede: Tx;
  features: { icon: IconKey; title: Tx; body: Tx }[];
  steps: { title: Tx; body: Tx }[];
  faq: { q: Tx; a: Tx }[];
}

export const SITE = 'https://www.hr-share.com';

/** Official public phones (owner, 2026-11-28 / 2026-11-29). Same numbers as
 *  the landing footer and the Organization JSON-LD in index.html. */
export const PHONES = [
  { display: '017 201 410', tel: 'tel:+85517201410' },
  { display: '093 201 410', tel: 'tel:+85593201410' },
];

export const GOLD: IndustryPageData = {
  slug: 'gold-shop-software-cambodia',
  icon: 'scale',
  name: { en: 'Gold shops', km: 'ហាងមាស' },
  title: {
    en: 'Gold Shop Software for Cambodia — Price by Weight, Stock & POS | Smart HRMS',
    km: 'កម្មវិធីគ្រប់គ្រងហាងមាស — គិតតម្លៃតាមទម្ងន់ ស្តុក និង POS | Smart HRMS',
  },
  description: {
    en: 'Smart HRMS prices each gold piece from today’s market price and its weight in chi, damleung, hun, li or grams. Sell at the POS, print invoices with photos, and keep stock, staff and payroll in one Khmer and English system.',
    km: 'Smart HRMS គិតតម្លៃមាសនីមួយៗ ពីតម្លៃទីផ្សារថ្ងៃនេះ និងទម្ងន់ ជាជី ដំឡឹង ហ៊ុន លី ឬក្រាម។ លក់តាម POS បោះពុម្ពវិក្កយបត្រមានរូបភាព និងគ្រប់គ្រងស្តុក បុគ្គលិក និងប្រាក់ខែ ក្នុងប្រព័ន្ធតែមួយ ជាភាសាខ្មែរ និងអង់គ្លេស។',
  },
  eyebrow: { en: 'For gold & jewellery shops', km: 'សម្រាប់ហាងមាស និងគ្រឿងអលង្ការ' },
  h1: { en: 'Gold shop software that prices by weight', km: 'កម្មវិធីហាងមាស ដែលគិតតម្លៃតាមទម្ងន់' },
  lede: {
    en: 'Enter today’s gold price once. Every piece follows it — its weight times the selling price per chi — so the counter, the invoice and the stock list always agree.',
    km: 'បញ្ចូលតម្លៃមាសថ្ងៃនេះតែម្តង។ មាសគ្រប់ដុំធ្វើតាមតម្លៃនោះ — ទម្ងន់ គុណនឹងតម្លៃលក់ក្នុងមួយជី — ដូច្នេះតុលក់ វិក្កយបត្រ និងបញ្ជីស្តុក តែងតែត្រូវគ្នា។',
  },
  features: [
    { icon: 'trend',
      title: { en: 'Today’s gold price, Sell and Buy', km: 'តម្លៃមាសថ្ងៃនេះ លក់ចេញ និងទិញចូល' },
      body: { en: 'Set the selling and buying price per chi for each kind of gold, such as ornament gold and bar gold. The time of each price is kept.',
              km: 'កំណត់តម្លៃលក់ចេញ និងទិញចូលក្នុងមួយជី សម្រាប់មាសនីមួយៗ ដូចជាមាសគ្រឿង និងមាសដុំ។ ម៉ោងនៃតម្លៃនីមួយៗត្រូវបានរក្សាទុក។' } },
    { icon: 'scale',
      title: { en: 'Cambodian weight units', km: 'ខ្នាតទម្ងន់ខ្មែរ' },
      body: { en: 'Weigh in damleung, chi, hun, li or grams. The price is worked out from the weight, so nobody types it by hand.',
              km: 'ថ្លឹងជា ដំឡឹង ជី ហ៊ុន លី ឬក្រាម។ តម្លៃគណនាចេញពីទម្ងន់ ដូច្នេះមិនចាំបាច់វាយបញ្ចូលដោយដៃទេ។' } },
    { icon: 'tag',
      title: { en: 'Making fee on its own line', km: 'ថ្លៃឈ្នួល ដាច់ដោយឡែក' },
      body: { en: 'The making fee is not mixed into the gold price. It is sold on a separate line, so the customer sees both.',
              km: 'ថ្លៃឈ្នួលមិនលាយចូលក្នុងតម្លៃមាសទេ។ វាលក់ជាបន្ទាត់ដាច់ដោយឡែក ដូច្នេះអតិថិជនឃើញទាំងពីរ។' } },
    { icon: 'receipt',
      title: { en: 'Invoices with photos', km: 'វិក្កយបត្រមានរូបភាព' },
      body: { en: 'A4 or A5 invoices show each line as weight × price per chi with the time of the price, and up to three photos of the pieces sold.',
              km: 'វិក្កយបត្រ A4 ឬ A5 បង្ហាញបន្ទាត់នីមួយៗជា ទម្ងន់ × តម្លៃក្នុងមួយជី ជាមួយម៉ោងនៃតម្លៃ និងរូបភាពមាសដែលបានលក់ រហូតដល់បីសន្លឹក។' } },
    { icon: 'box',
      title: { en: 'Stock you can count', km: 'ស្តុកដែលរាប់បាន' },
      body: { en: 'Each piece keeps its weight and count. Sales take it out of stock, and a low-stock mark shows what to restock.',
              km: 'មាសនីមួយៗរក្សាទម្ងន់ និងចំនួនរបស់វា។ ការលក់កាត់ចេញពីស្តុក ហើយសញ្ញាស្តុកទាបបង្ហាញអ្វីដែលត្រូវបំពេញ។' } },
    { icon: 'calc',
      title: { en: 'Gold calculator', km: 'ម៉ាស៊ីនគណនាមាស' },
      body: { en: 'Work out what any weight is worth at today’s Sell or Buy price before you quote it.',
              km: 'គណនាតម្លៃនៃទម្ងន់ណាមួយ តាមតម្លៃលក់ចេញ ឬទិញចូលថ្ងៃនេះ មុនពេលប្រាប់តម្លៃអតិថិជន។' } },
    { icon: 'users',
      title: { en: 'Staff and payroll in the same system', km: 'បុគ្គលិក និងប្រាក់ខែ ក្នុងប្រព័ន្ធតែមួយ' },
      body: { en: 'Fingerprint attendance (ZKTeco), payroll with Tax on Salary and NSSF, and accounting run alongside the shop.',
              km: 'វត្តមានតាមស្នាមម្រាមដៃ (ZKTeco) ប្រាក់ខែជាមួយពន្ធលើប្រាក់ខែ និង ប.ស.ស និងគណនេយ្យ ដំណើរការជាមួយហាងរបស់អ្នក។' } },
    { icon: 'globe',
      title: { en: 'Khmer and English, phone and computer', km: 'ខ្មែរ និងអង់គ្លេស លើទូរស័ព្ទ និងកុំព្យូទ័រ' },
      body: { en: 'Staff use it in Khmer or English, on a computer or in the phone app.',
              km: 'បុគ្គលិកប្រើជាភាសាខ្មែរ ឬអង់គ្លេស លើកុំព្យូទ័រ ឬក្នុងកម្មវិធីទូរស័ព្ទ។' } },
  ],
  steps: [
    { title: { en: 'Enter today’s price', km: 'បញ្ចូលតម្លៃថ្ងៃនេះ' },
      body: { en: 'Type the Sell and Buy price per chi for each kind of gold.',
              km: 'វាយបញ្ចូលតម្លៃលក់ចេញ និងទិញចូលក្នុងមួយជី សម្រាប់មាសនីមួយៗ។' } },
    { title: { en: 'Add your pieces', km: 'បញ្ចូលមាសរបស់អ្នក' },
      body: { en: 'Give each piece its kind of gold, weight and unit. Add a making fee and photos if you like.',
              km: 'កំណត់ប្រភេទមាស ទម្ងន់ និងខ្នាត ឱ្យមាសនីមួយៗ។ បន្ថែមថ្លៃឈ្នួល និងរូបភាព បើចង់។' } },
    { title: { en: 'Sell', km: 'លក់' },
      body: { en: 'At the POS or on an invoice, the price comes from the weight and today’s rate.',
              km: 'នៅ POS ឬលើវិក្កយបត្រ តម្លៃគណនាចេញពីទម្ងន់ និងតម្លៃថ្ងៃនេះ។' } },
  ],
  faq: [
    { q: { en: 'Which weight units can I use?', km: 'តើខ្ញុំអាចប្រើខ្នាតទម្ងន់អ្វីខ្លះ?' },
      a: { en: 'Damleung, chi, hun, li and grams. Each piece keeps the unit it was weighed in.',
           km: 'ដំឡឹង ជី ហ៊ុន លី និងក្រាម។ មាសនីមួយៗរក្សាខ្នាតដែលវាត្រូវបានថ្លឹង។' } },
    { q: { en: 'What happens when the gold price changes?', km: 'តើមានអ្វីកើតឡើង នៅពេលតម្លៃមាសប្រែប្រួល?' },
      a: { en: 'Enter the new price. Pieces that follow it take the new price; invoices already issued keep the price they were sold at.',
           km: 'បញ្ចូលតម្លៃថ្មី។ មាសដែលធ្វើតាមតម្លៃនោះ នឹងយកតម្លៃថ្មី ចំណែកវិក្កយបត្រដែលបានចេញរួច រក្សាតម្លៃពេលលក់។' } },
    { q: { en: 'Is the making fee part of the gold price?', km: 'តើថ្លៃឈ្នួលរាប់បញ្ចូលក្នុងតម្លៃមាសដែរឬទេ?' },
      a: { en: 'No. It is sold on its own line, next to the gold.',
           km: 'ទេ។ វាលក់ជាបន្ទាត់ដាច់ដោយឡែក នៅក្បែរមាស។' } },
    { q: { en: 'Can I also sell things with a fixed price?', km: 'តើខ្ញុំអាចលក់ទំនិញតម្លៃថេរផងដែរទេ?' },
      a: { en: 'Yes. Boxes, repairs or other services can have a fixed price, next to the gold that follows the market.',
           km: 'បាន។ ប្រអប់ ការជួសជុល ឬសេវាកម្មផ្សេងៗ អាចមានតម្លៃថេរ នៅក្បែរមាសដែលធ្វើតាមតម្លៃទីផ្សារ។' } },
    { q: { en: 'Does it work in Khmer?', km: 'តើវាដំណើរការជាភាសាខ្មែរដែរឬទេ?' },
      a: { en: 'Yes. The app works in Khmer and English.',
           km: 'បាទ/ចាស។ កម្មវិធីដំណើរការជាភាសាខ្មែរ និងអង់គ្លេស។' } },
  ],
};

export const FUEL: IndustryPageData = {
  slug: 'fuel-gas-sales-cambodia',
  icon: 'fuel',
  name: { en: 'Fuel & gas sellers', km: 'អ្នកលក់ប្រេង និងហ្គាស' },
  title: {
    en: 'Fuel & Gas Sales Software for Cambodia — Diesel and LPG by the Litre | Smart HRMS',
    km: 'កម្មវិធីលក់ប្រេង និងហ្គាស — ម៉ាស៊ូត និង LPG តាមលីត្រ | Smart HRMS',
  },
  description: {
    en: 'Sell diesel and LPG by the litre or by amount in riel or dollars, see each tank’s level with a LOW warning, and take KHQR payments. Stock, staff and payroll stay in the same Khmer and English system.',
    km: 'លក់ម៉ាស៊ូត និង LPG តាមលីត្រ ឬតាមចំនួនទឹកប្រាក់ ជារៀល ឬដុល្លារ មើលកម្រិតធុងនីមួយៗ ជាមួយការព្រមានពេលទាប ហើយទទួលការទូទាត់ KHQR។ ស្តុក បុគ្គលិក និងប្រាក់ខែ នៅក្នុងប្រព័ន្ធតែមួយ ជាភាសាខ្មែរ និងអង់គ្លេស។',
  },
  eyebrow: { en: 'For fuel and gas sellers', km: 'សម្រាប់អ្នកលក់ប្រេង និងហ្គាស' },
  h1: { en: 'Sell diesel and LPG by the litre, in riel or dollars', km: 'លក់ម៉ាស៊ូត និង LPG តាមលីត្រ ជារៀល ឬដុល្លារ' },
  lede: {
    en: 'Quick Order puts each fuel on one big tile with its tank level. Type the litres, or the amount the customer wants to pay, and the other is worked out for you.',
    km: 'Quick Order ដាក់ប្រេងនីមួយៗលើប្រអប់ធំមួយ ជាមួយកម្រិតធុងរបស់វា។ វាយចំនួនលីត្រ ឬចំនួនទឹកប្រាក់ដែលអតិថិជនចង់បង់ ហើយមួយទៀតនឹងគណនាឱ្យអ្នក។',
  },
  features: [
    { icon: 'fuel',
      title: { en: 'Diesel and LPG as quick items', km: 'ម៉ាស៊ូត និង LPG ជាទំនិញរហ័ស' },
      body: { en: 'Each fuel is a quick item with its own price in riel or dollars, ready to sell with one tap.',
              km: 'ប្រេងនីមួយៗជាទំនិញរហ័ស មានតម្លៃផ្ទាល់ខ្លួនជារៀល ឬដុល្លារ ត្រៀមលក់ដោយចុចតែម្តង។' } },
    { icon: 'coins',
      title: { en: 'Litres, riel or dollars', km: 'លីត្រ រៀល ឬដុល្លារ' },
      body: { en: 'Sell by litres, by a riel amount or by a dollar amount, with preset buttons for the amounts you sell most.',
              km: 'លក់តាមលីត្រ តាមចំនួនរៀល ឬតាមចំនួនដុល្លារ ជាមួយប៊ូតុងកំណត់ស្រាប់ សម្រាប់ចំនួនដែលលក់ញឹកញាប់។' } },
    { icon: 'gauge',
      title: { en: 'Tank level at a glance', km: 'កម្រិតធុង មើលឃើញភ្លាម' },
      body: { en: 'Each tank tile shows stock on hand against the tank’s capacity, a minimum line, and LOW when it falls below.',
              km: 'ប្រអប់ធុងនីមួយៗបង្ហាញស្តុកដែលមាន ធៀបនឹងចំណុះធុង បន្ទាត់អប្បបរមា និងពាក្យ «ទាប» នៅពេលធ្លាក់ក្រោម។' } },
    { icon: 'qr',
      title: { en: 'KHQR payment', km: 'ទូទាត់ KHQR' },
      body: { en: 'Show a KHQR code for the amount, in riel or dollars, and the customer pays from a bank app.',
              km: 'បង្ហាញកូដ KHQR សម្រាប់ចំនួនទឹកប្រាក់ ជារៀល ឬដុល្លារ ហើយអតិថិជនបង់តាមកម្មវិធីធនាគារ។' } },
    { icon: 'box',
      title: { en: 'Stock in and out', km: 'ស្តុកចូល និងចេញ' },
      body: { en: 'Fuel bought in on a bill goes into stock and every sale takes it out, so the tank level stays current.',
              km: 'ប្រេងដែលទិញចូលតាមវិក្កយបត្រទិញ ចូលស្តុក ហើយការលក់នីមួយៗកាត់ចេញ ដូច្នេះកម្រិតធុងតែងតែទាន់សម័យ។' } },
    { icon: 'store',
      title: { en: 'One login, every branch', km: 'ចូលតែម្តង គ្រប់សាខា' },
      body: { en: 'Run several locations in one company. Items can be kept per warehouse.',
              km: 'គ្រប់គ្រងទីតាំងច្រើន ក្នុងក្រុមហ៊ុនតែមួយ។ ទំនិញអាចរក្សាទុកតាមឃ្លាំង។' } },
    { icon: 'users',
      title: { en: 'Staff and payroll in the same system', km: 'បុគ្គលិក និងប្រាក់ខែ ក្នុងប្រព័ន្ធតែមួយ' },
      body: { en: 'Attendance by fingerprint (ZKTeco), QR or GPS check-in, and payroll with Tax on Salary and NSSF.',
              km: 'វត្តមានតាមស្នាមម្រាមដៃ (ZKTeco) QR ឬ GPS និងប្រាក់ខែជាមួយពន្ធលើប្រាក់ខែ និង ប.ស.ស។' } },
    { icon: 'phone',
      title: { en: 'Made for the phone', km: 'បង្កើតសម្រាប់ទូរស័ព្ទ' },
      body: { en: 'Quick Order runs in the phone app, so staff can sell wherever the customer is.',
              km: 'Quick Order ដំណើរការក្នុងកម្មវិធីទូរស័ព្ទ ដូច្នេះបុគ្គលិកអាចលក់បាន គ្រប់ទីកន្លែងដែលអតិថិជននៅ។' } },
  ],
  steps: [
    { title: { en: 'Add your fuels', km: 'បញ្ចូលប្រេងរបស់អ្នក' },
      body: { en: 'Add diesel and LPG as quick items, with price, unit and tank capacity.',
              km: 'បញ្ចូលម៉ាស៊ូត និង LPG ជាទំនិញរហ័ស ជាមួយតម្លៃ ខ្នាត និងចំណុះធុង។' } },
    { title: { en: 'Receive stock', km: 'ទទួលស្តុក' },
      body: { en: 'Record what you buy in, and the tank tile fills up.',
              km: 'កត់ត្រាអ្វីដែលអ្នកទិញចូល ហើយប្រអប់ធុងនឹងកើនឡើង។' } },
    { title: { en: 'Sell', km: 'លក់' },
      body: { en: 'Tap the fuel, type litres or an amount, and take cash or KHQR.',
              km: 'ចុចលើប្រេង វាយលីត្រ ឬចំនួនទឹកប្រាក់ ហើយទទួលសាច់ប្រាក់ ឬ KHQR។' } },
  ],
  faq: [
    { q: { en: 'Can a customer pay a round amount, like 20,000 riel?', km: 'តើអតិថិជនអាចបង់ចំនួនគត់ ដូចជា ២០,០០០ រៀល បានទេ?' },
      a: { en: 'Yes. Type the amount in riel or dollars and the litres are worked out.',
           km: 'បាន។ វាយចំនួនទឹកប្រាក់ជារៀល ឬដុល្លារ ហើយចំនួនលីត្រនឹងគណនាឱ្យ។' } },
    { q: { en: 'How is the tank level worked out?', km: 'តើកម្រិតធុងគណនាយ៉ាងដូចម្តេច?' },
      a: { en: 'From stock on hand: what you received minus what you sold. Set the tank capacity and a minimum, and the tile warns you when it runs low.',
           km: 'ពីស្តុកដែលមាន៖ អ្វីដែលបានទទួល ដកអ្វីដែលបានលក់។ កំណត់ចំណុះធុង និងអប្បបរមា ហើយប្រអប់នឹងព្រមាន នៅពេលជិតអស់។' } },
    { q: { en: 'Does it read pump meters?', km: 'តើវាអានកុងទ័រស្នប់ដែរឬទេ?' },
      a: { en: 'Not yet. Sales are entered in the app; pump meter readings and shift totals are not part of it today.',
           km: 'មិនទាន់ទេ។ ការលក់បញ្ចូលក្នុងកម្មវិធី។ ការអានកុងទ័រស្នប់ និងសរុបតាមវេន មិនទាន់មាននៅឡើយទេ។' } },
    { q: { en: 'Can I sell other things too?', km: 'តើខ្ញុំអាចលក់របស់ផ្សេងទៀតផងដែរទេ?' },
      a: { en: 'Yes. Drinks, engine oil or anything else can be sold as normal items next to the fuel.',
           km: 'បាន។ ភេសជ្ជៈ ប្រេងម៉ាស៊ីន ឬទំនិញផ្សេងៗ អាចលក់ជាទំនិញធម្មតា នៅក្បែរប្រេង។' } },
  ],
};

export const INDUSTRY_PAGES: IndustryPageData[] = [GOLD, FUEL];

/** Words shared by every industry page. */
export const UI = {
  home:       { en: 'Home', km: 'ទំព័រដើម' },
  signIn:     { en: 'Sign in', km: 'ចូលប្រើប្រាស់' },
  telegram:   { en: 'Message us on Telegram', km: 'ផ្ញើសារតាម Telegram' },
  call:       { en: 'Call', km: 'ទូរស័ព្ទ' },
  features:   { en: 'What it does', km: 'មុខងារ' },
  steps:      { en: 'How it works', km: 'របៀបដំណើរការ' },
  faq:        { en: 'Questions', km: 'សំណួរញឹកញាប់' },
  ctaTitle:   { en: 'Want to see it with your own items?', km: 'ចង់មើលវាជាមួយទំនិញរបស់អ្នកមែនទេ?' },
  ctaBody:    { en: 'Message us on Telegram or call, and we will show you a demo.', km: 'ផ្ញើសារមកយើងតាម Telegram ឬទូរស័ព្ទមក ហើយយើងនឹងបង្ហាញការសាកល្បងជូន។' },
  ctaForm:    { en: 'Send your requirements', km: 'ផ្ញើតម្រូវការរបស់អ្នក' },
  alsoFor:    { en: 'Also for', km: 'សម្រាប់ផងដែរ' },
  labourGuide:{ en: 'Cambodia labour law guide', km: 'ការណែនាំច្បាប់ការងារកម្ពុជា' },
  tagline:    { en: 'HR, payroll, POS and accounting for Cambodian businesses.', km: 'ធនធានមនុស្ស ប្រាក់ខែ POS និងគណនេយ្យ សម្រាប់អាជីវកម្មកម្ពុជា។' },
  otherLang:  { en: 'ខ្មែរ', km: 'English' },
  /** On a phone, so the header keeps the whole "Smart HRMS" name. */
  otherLangShort: { en: 'ខ្មែរ', km: 'EN' },
} satisfies Record<string, Tx>;

export function industryPath(slug: string, lang: MLang): string {
  return lang === 'km' ? `/km/${slug}` : `/${slug}`;
}

/** The industry page a path asks for, or null. A trailing slash is fine. */
export function industryRoute(pathname: string): { page: IndustryPageData; lang: MLang } | null {
  const m = /^\/(?:(km)\/)?([a-z0-9-]+)\/?$/.exec(pathname);
  if (!m) return null;
  const page = INDUSTRY_PAGES.find(p => p.slug === m[2]);
  return page ? { page, lang: m[1] === 'km' ? 'km' : 'en' } : null;
}

/** Head tags for one page in one language — used in the browser and by the
 *  build-time prerender, so both write the same tags. */
export function industryHead(page: IndustryPageData, lang: MLang) {
  const url = SITE + industryPath(page.slug, lang);
  const en = SITE + industryPath(page.slug, 'en');
  const km = SITE + industryPath(page.slug, 'km');
  return {
    title: page.title[lang],
    description: page.description[lang],
    path: industryPath(page.slug, lang),
    url,
    htmlLang: lang,
    ogLocale: lang === 'km' ? 'km_KH' : 'en_US',
    alternates: [
      { hreflang: 'km', href: km },
      { hreflang: 'en', href: en },
      { hreflang: 'x-default', href: en },
    ],
    jsonLd: {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'WebPage',
          '@id': url + '#webpage',
          url,
          name: page.title[lang],
          description: page.description[lang],
          inLanguage: lang,
          isPartOf: { '@id': SITE + '/#website' },
          publisher: { '@id': SITE + '/#organization' },
        },
        {
          '@type': 'FAQPage',
          '@id': url + '#faq',
          inLanguage: lang,
          mainEntity: page.faq.map(f => ({
            '@type': 'Question',
            name: f.q[lang],
            acceptedAnswer: { '@type': 'Answer', text: f.a[lang] },
          })),
        },
      ],
    },
  };
}
