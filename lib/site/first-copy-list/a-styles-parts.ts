import type { FirstCopyItem } from "./index"

/**
 * Release 0.5.8, unit A: the shared parts that hold look, copied unchanged from
 * `components/ui`, and the values of the public look. The parts import each
 * other at their new place.
 */
export const stylesPartsItems: readonly FirstCopyItem[] = [
  {
    kind: "styles", name: "tokens", template: "styles/tokens.css", required: true,
    files: [{ to: "site/styles/tokens.css", from: "lib/site/templates/styles/tokens.css" }],
  },
  {
    kind: "part", name: "button", template: "ui/button.tsx", required: true,
    files: [{
      to: "site/parts/ui/button.tsx", from: "lib/site/templates/ui/button.tsx",
      imports: { "@/lib/utils": "allowed" },
    }],
  },
  {
    kind: "part", name: "accordion", template: "ui/accordion.tsx", required: true,
    files: [{
      to: "site/parts/ui/accordion.tsx", from: "lib/site/templates/ui/accordion.tsx",
      imports: { "@/components/block-kit/heading-slot": "allowed", "@/lib/utils": "allowed" },
    }],
  },
  {
    kind: "part", name: "card", template: "ui/card.tsx", required: true,
    files: [{
      to: "site/parts/ui/card.tsx", from: "lib/site/templates/ui/card.tsx",
      imports: { "@/lib/utils": "allowed" },
    }],
  },
  {
    kind: "part", name: "sonner", template: "ui/sonner.tsx", required: true,
    files: [{
      to: "site/parts/ui/sonner.tsx", from: "lib/site/templates/ui/sonner.tsx",
      imports: {},
    }],
  },
  {
    kind: "part", name: "public-surface", template: "ui/public-surface.tsx", required: true,
    files: [{
      to: "site/parts/ui/public-surface.tsx", from: "lib/site/templates/ui/public-surface.tsx",
      imports: { "@/lib/site/public-portal": "allowed" },
    }],
  },
]
