import type { FirstCopyItem } from "./index"

/** The style file of the header or the footer: `pnpm blocks:sync` adds each `.css` file of the folder to the CSS of the public site. */
const styleFile = (name: "header" | "footer") => ({
  to: `site/${name}/${name}.css`,
  content: `/* The CSS of the ${name} of your site. The admin does not load it. */\n`,
})
const BEHAVIOUR = {
  "@/components/public/behaviour/menu-link": "allowed",
  "@/components/menu-icons": "allowed",
  "@/lib/i18n/public-messages": "allowed",
  "@/lib/menu/public-contract": "allowed",
} as const
const PARTS = { "@/lib/site/parts.generated": "allowed" } as const
const LOCALE = { "@/components/public/presentation-locale": "allowed" } as const

/** Release 0.5.8, unit B: the header, the footer and the shared parts that they use. */
export const chromeItems: readonly FirstCopyItem[] = [
  {
    kind: "part", name: "navigation-menu", template: "ui/navigation-menu.tsx", required: true,
    files: [{
      to: "site/parts/ui/navigation-menu.tsx", from: "lib/site/templates/ui/navigation-menu.tsx",
      imports: { "@/lib/utils": "allowed" },
    }],
  },
  {
    kind: "part", name: "sheet", template: "ui/sheet.tsx", required: true,
    files: [{
      to: "site/parts/ui/sheet.tsx", from: "lib/site/templates/ui/sheet.tsx",
      imports: { "@/lib/utils": "allowed", "./public-surface": "copied", "./button": "copied" },
    }],
  },
  {
    kind: "part", name: "dropdown-menu", template: "ui/dropdown-menu.tsx", required: true,
    files: [{
      to: "site/parts/ui/dropdown-menu.tsx", from: "lib/site/templates/ui/dropdown-menu.tsx",
      imports: { "@/lib/utils": "allowed", "./public-surface": "copied" },
    }],
  },
  {
    kind: "part", name: "separator", template: "ui/separator.tsx", required: true,
    files: [{
      to: "site/parts/ui/separator.tsx", from: "lib/site/templates/ui/separator.tsx",
      imports: { "@/lib/utils": "allowed" },
    }],
  },
  {
    kind: "chrome", name: "header", template: "header", required: true,
    files: [
      {
        to: "site/header/index.tsx", from: "lib/site/templates/header/index.tsx",
        imports: {
          "@/components/public/behaviour/site-header-fit": "allowed", "@/components/public/behaviour/without-javascript": "allowed",
          "@/lib/i18n/public-messages": "allowed", "@/lib/menu/public-contract": "allowed", "@/lib/utils": "allowed",
          "./account-buttons": "copied", "./language-switcher": "copied", "./main-menu": "copied", "./phone-menu": "copied",
        },
      },
      {
        to: "site/header/main-menu.tsx", from: "lib/site/templates/header/main-menu.tsx",
        imports: {
          ...BEHAVIOUR, ...LOCALE, ...PARTS, "@/components/public/behaviour/use-menu-panels": "allowed",
          "@/components/public/behaviour/use-menu-pathname": "allowed", "@/lib/utils": "allowed",
        },
      },
      {
        to: "site/header/phone-menu.tsx", from: "lib/site/templates/header/phone-menu.tsx",
        imports: {
          ...BEHAVIOUR, ...LOCALE, ...PARTS, "@/components/public/behaviour/use-menu-pathname": "allowed",
          "@/components/public/behaviour/use-phone-menu": "allowed", "@/lib/utils": "allowed", "./account-buttons": "copied",
        },
      },
      {
        to: "site/header/language-switcher.tsx", from: "lib/site/templates/header/language-switcher.tsx",
        imports: {
          ...PARTS, "@/components/public/behaviour/use-languages": "allowed", "@/components/public/behaviour/without-javascript": "allowed",
          "@/lib/i18n/public-messages": "allowed", "@/lib/menu/public-contract": "allowed",
        },
      },
      {
        to: "site/header/account-buttons.tsx", from: "lib/site/templates/header/account-buttons.tsx",
        imports: { ...LOCALE, ...PARTS, "@/components/public/behaviour/use-account": "allowed", "@/lib/i18n/public-messages": "allowed" },
      },
      styleFile("header"),
    ],
  },
  {
    kind: "chrome", name: "footer", template: "footer", required: true,
    files: [
      {
        to: "site/footer/index.tsx", from: "lib/site/templates/footer/index.tsx",
        imports: { ...BEHAVIOUR, ...PARTS, "@/lib/utils": "allowed" },
      },
      styleFile("footer"),
    ],
  },
]
