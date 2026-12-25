import type { Lang } from "./locale";

export type PrivacyContent = {
  title: string;
  intro: string;
  sections: { heading: string; text: string }[];
};

/** Text of the privacy page. Keep it in line with docs/DEPLOY.md (section 13): what Umami stores. */
export const PRIVACY: Record<Lang, PrivacyContent> = {
  ru: {
    title: "Конфиденциальность",
    intro: "Коротко: аналитика на сайте без cookie и без хранения IP-адресов.",
    sections: [
      {
        heading: "Что мы собираем",
        text: "Для статистики посещений мы используем Umami — программу с открытым кодом, установленную на нашем собственном сервере. Она учитывает адрес страницы, источник перехода (откуда пришёл посетитель), страну, тип браузера и устройства, размер экрана, язык сайта и несколько ключевых действий (например, «закончил онбординг»). Содержимое ваших оценок и данные аккаунта в эту статистику не попадают.",
      },
      {
        heading: "Cookie и IP-адреса",
        text: "Аналитика не ставит cookie и не использует другие способы отслеживания между сайтами. IP-адрес не сохраняется: из него получают только страну, после чего он отбрасывается. Поэтому отдельное согласие на аналитику не требуется. Отдельно сайт использует cookie сессии — только чтобы запомнить ваши оценки и рекомендации.",
      },
      {
        heading: "Где хранятся данные",
        text: "Статистика хранится в базе данных на нашем сервере. Мы не передаём её сторонним сервисам аналитики и рекламы, а скрипт загружается с нашего же домена.",
      },
      {
        heading: "Страна для «Где посмотреть»",
        text: "Блок «Where to watch» на английских страницах фильмов показывает сервисы для вашей страны. Страну мы определяем по часовому поясу браузера, IP-адрес для этого не используется. Выбранную вами страну сайт запоминает только в вашем браузере (localStorage). На сервер уходит один двухбуквенный код страны, больше ничего. Данные о сервисах — JustWatch, через TMDB.",
      },
      {
        heading: "Как отказаться",
        text: "Включите в браузере запрет отслеживания (Do Not Track) или заблокируйте скрипт — сайт продолжит работать без изменений.",
      },
    ],
  },
  en: {
    title: "Privacy",
    intro: "In short: our analytics uses no cookies and does not store IP addresses.",
    sections: [
      {
        heading: "What we collect",
        text: "To count visits we use Umami, open-source software running on our own server. It records the page address, the referrer (where a visitor came from), the country, the browser and device type, the screen size, the site language and a few key actions (for example, “finished onboarding”). The content of your ratings and your account data are not part of these statistics.",
      },
      {
        heading: "Cookies and IP addresses",
        text: "Analytics sets no cookies and does not track you across websites. IP addresses are not stored: only the country is derived from one, and the address is then discarded. That is why no consent banner is needed for analytics. Separately, the site uses a session cookie, only to remember your ratings and recommendations.",
      },
      {
        heading: "Where the data is stored",
        text: "The statistics are kept in a database on our own server. We do not pass them to third-party analytics or advertising services, and the script is loaded from our own domain.",
      },
      {
        heading: "Country for “Where to watch”",
        text: "The “Where to watch” block on English movie pages shows services for your country. We take the country from your browser’s time zone; your IP address is not used for it. A country you choose is remembered only in your browser (localStorage). The server receives a two-letter country code and nothing else. The data about services is JustWatch’s, via TMDB.",
      },
      {
        heading: "How to opt out",
        text: "Turn on Do Not Track in your browser or block the script — the site works the same without it.",
      },
    ],
  },
};
