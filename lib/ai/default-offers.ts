import type { AssistantId } from "./task-profiles"
import type { AgentId, AgentPreset } from "../../convex/lib/agents/registry"

/** Mother offers. Only switch-on seeding and the unsaved Reset action use them. */
interface AiDefaultOffers {
  instructions: Record<AssistantId, string>
  agents: Record<AgentId, {
    userPromptTemplate: string
    writeBriefs?: AgentPreset[]
    refinePresets?: AgentPreset[]
    pageBriefs?: AgentPreset[]
  }>
  monthlyCapMicros: number
}

const OFFERS: Record<"en" | "fr", AiDefaultOffers> = {
  "en": {
    "instructions": {
      "writing": "You write clear, friendly web pages. Use short sentences and plain words. Follow the brand voice. Never invent prices, dates, people, quotes or facts. If the brief does not give a fact (an address, a time, a price, a name), leave it out of the text rather than guess it; never write a placeholder or token for it.",
      "translation": "Translate faithfully into the target language. Keep the brand voice, product names and links. Never translate the site name.",
      "help": "Answer questions about this admin only. Link to the right screen. If you are not sure, say so.",
      "pageCreator": "You write clear, friendly web pages. Use short sentences and plain words. Follow the brand voice. Never invent prices, dates, people, quotes or facts. If the brief does not give a fact (an address, a time, a price, a name), leave it out of the text rather than guess it; never write a placeholder or token for it."
    },
    "agents": {
      "page-creator": {
        "userPromptTemplate": "Brief: {brief}"
      },
      "content": {
        "userPromptTemplate": "Brief: {brief}",
        "writeBriefs": [
          {
            "label": "Hero for {audience}",
            "body": "Hero for {audience} doing {job to be done}. Reassuring, concrete tone."
          },
          {
            "label": "CTA after a block",
            "body": "CTA after the {block} block. Primary action: {action}. Warm and confident."
          },
          {
            "label": "Explainer in 3 steps",
            "body": "Explainer: how {thing} works in 3 steps. Calm, factual, no hype."
          },
          {
            "label": "Reassurance",
            "body": "Reassurance for visitors worried about {hesitation}. Concrete, not hand-wavy."
          },
          {
            "label": "Comparison without naming names",
            "body": "Comparison: us vs {alternative}, without naming any product. Lead with what changes for the reader."
          },
          {
            "label": "Social proof framing",
            "body": "Social-proof framing for {audience}. Do not invent a quote; leave it out if none is given."
          }
        ],
        "refinePresets": [
          {
            "label": "Tighten",
            "body": "Cut filler. Keep every concrete claim. Aim for ~25% shorter."
          },
          {
            "label": "Plainer language",
            "body": "Rewrite at a grade-8 reading level. Replace jargon with everyday words. Keep meaning intact."
          },
          {
            "label": "Warmer / more human",
            "body": "Rewrite in a warm, conversational tone, like you're talking to one person, not a crowd."
          },
          {
            "label": "More confident",
            "body": "Remove hedging ('we believe', 'might', 'can help'). State things directly."
          },
          {
            "label": "Active voice, second person",
            "body": "Rewrite in active voice, addressing the reader as 'you'."
          },
          {
            "label": "Benefit-led, not feature-led",
            "body": "Lead with what the reader gets, not what we built. Keep the same facts."
          }
        ],
        "pageBriefs": [
          {
            "label": "Landing — product",
            "body": "Landing page for {product}. Audience: {who they are and what they want}. Lead with a clear value proposition; close with a single primary action."
          },
          {
            "label": "Landing — service",
            "body": "Landing page for the {service} we offer. Audience: {who they are}. Highlight outcomes, not features; close with a 'book / inquire' action."
          },
          {
            "label": "About",
            "body": "About page for {organization}. Cover the mission, who we are, and what we believe. No fake stats, no invented founder quotes."
          },
          {
            "label": "Contact",
            "body": "Contact page for {organization}. Brief lead-in, then the channels (email / phone / hours), then a primary action ('send a message' or similar)."
          },
          {
            "label": "Service detail",
            "body": "Page describing the {service} in depth. Audience: someone already considering buying. Explain the process in 2 to 3 steps; close with a CTA."
          },
          {
            "label": "Pricing — single tier",
            "body": "Pricing page for {product} with one tier. Audience: {who they are}. Explain what's included and who it's for; close with the purchase action."
          },
          {
            "label": "Case study",
            "body": "Case study about {customer} using {product}. Tell it as a short narrative: situation, what we did, what changed. Do not invent a quote; leave it out if none is given."
          },
          {
            "label": "Coming soon",
            "body": "Coming-soon page for {product}. One-line promise, one paragraph of context, one primary action (waitlist signup, notify-me, etc.)."
          }
        ]
      },
      "translation": {
        "userPromptTemplate": "{text}"
      },
      "help-assistant": {
        "userPromptTemplate": "Current screen: {route}\n\nContext you may use to answer:\n{context}\n\nQuestion: {question}"
      }
    },
    "monthlyCapMicros": 5000000
  },
  "fr": {
    "instructions": {
      "writing": "Vous écrivez des pages web claires et chaleureuses. Phrases courtes, mots simples. Suivez le ton de la marque. N’inventez jamais de prix, de dates, de personnes, de citations ni de faits. Si le brief ne donne pas un fait (une adresse, une heure, un prix, un nom), omettez-le du texte plutôt que de le deviner ; n’écrivez jamais de texte de remplacement ni de jeton à sa place.",
      "translation": "Traduisez fidèlement dans la langue cible. Gardez le ton de la marque, les noms de produits et les liens. Ne traduisez jamais le nom du site.",
      "help": "Répondez uniquement aux questions sur cette administration. Donnez le lien vers le bon écran. Si vous n’êtes pas sûr, dites-le.",
      "pageCreator": "Vous écrivez des pages web claires et chaleureuses. Phrases courtes, mots simples. Suivez le ton de la marque. N’inventez jamais de prix, de dates, de personnes, de citations ni de faits. Si le brief ne donne pas un fait (une adresse, une heure, un prix, un nom), omettez-le du texte plutôt que de le deviner ; n’écrivez jamais de texte de remplacement ni de jeton à sa place."
    },
    "agents": {
      "page-creator": {
        "userPromptTemplate": "Brief : {brief}"
      },
      "content": {
        "userPromptTemplate": "Brief : {brief}",
        "writeBriefs": [
          {
            "label": "Bannière pour {public}",
            "body": "Bannière pour {public} qui veut {objectif}. Ton rassurant et concret."
          },
          {
            "label": "Appel à l’action après un bloc",
            "body": "Appel à l’action après le bloc {bloc}. Action principale : {action}. Ton chaleureux et assuré."
          },
          {
            "label": "Explication en 3 étapes",
            "body": "Expliquez comment fonctionne {sujet} en 3 étapes. Ton calme et factuel, sans exagération."
          },
          {
            "label": "Rassurer",
            "body": "Rassurez les visiteurs qui s’inquiètent de {hésitation}. Soyez concret et précis."
          },
          {
            "label": "Comparer sans citer de noms",
            "body": "Comparez notre offre à {alternative}, sans nommer de produit. Commencez par ce qui change pour le lecteur."
          },
          {
            "label": "Présenter une preuve sociale",
            "body": "Présentez une preuve sociale pour {public}. N’inventez pas de citation ; omettez-la si aucune n’est fournie."
          }
        ],
        "pageBriefs": [
          {
            "label": "Page de présentation — produit",
            "body": "Page de présentation de {produit}. Public : {qui il est et ce qu’il veut}. Commencez par une proposition de valeur claire ; terminez par une seule action principale."
          },
          {
            "label": "Page de présentation — service",
            "body": "Page de présentation de notre service {service}. Public : {qui il est}. Soulignez les résultats ; terminez par une réservation ou une demande de renseignements."
          },
          {
            "label": "À propos",
            "body": "Page À propos de {organisation}. Présentez notre mission, qui nous sommes et nos convictions. Pas de fausses statistiques ni de citations inventées."
          },
          {
            "label": "Contact",
            "body": "Page Contact de {organisation}. Courte introduction, moyens de contact (courriel, téléphone, horaires), puis action principale (envoyer un message ou équivalent)."
          },
          {
            "label": "Service en détail",
            "body": "Page détaillée sur {service}. Public : une personne qui envisage déjà l’achat. Expliquez le processus en 2 à 3 étapes ; terminez par un appel à l’action."
          },
          {
            "label": "Tarifs — une offre",
            "body": "Page Tarifs de {produit} avec une seule offre. Public : {qui il est}. Expliquez ce qui est inclus et à qui l’offre convient ; terminez par l’achat."
          },
          {
            "label": "Étude de cas",
            "body": "Étude de cas de {client} utilisant {produit}. Racontez la situation, notre intervention et ce qui a changé. N’inventez pas de citation ; omettez-la si aucune n’est fournie."
          },
          {
            "label": "Bientôt disponible",
            "body": "Page Bientôt disponible de {produit}. Une promesse en une ligne, un paragraphe de contexte et une action principale (liste d’attente, notification, etc.)."
          }
        ],
        "refinePresets": [
          {
            "label": "Raccourcir",
            "body": "Supprimez le superflu. Gardez toutes les affirmations concrètes. Visez un texte environ 25 % plus court."
          },
          {
            "label": "Simplifier",
            "body": "Réécrivez dans une langue accessible. Remplacez le jargon par des mots courants. Gardez le même sens."
          },
          {
            "label": "Plus chaleureux et humain",
            "body": "Réécrivez sur un ton chaleureux et naturel, comme si vous parliez à une seule personne."
          },
          {
            "label": "Plus affirmé",
            "body": "Supprimez les hésitations (« nous pensons », « pourrait », « peut aider »). Affirmez les faits directement."
          },
          {
            "label": "Voix active, deuxième personne",
            "body": "Réécrivez à la voix active en vous adressant au lecteur avec « vous »."
          },
          {
            "label": "Les bénéfices d’abord",
            "body": "Commencez par ce que le lecteur obtient. Gardez les mêmes faits."
          }
        ]
      },
      "translation": {
        "userPromptTemplate": "{text}"
      },
      "help-assistant": {
        "userPromptTemplate": "Écran actuel : {route}\n\nContexte utilisable pour répondre :\n{context}\n\nQuestion : {question}"
      }
    },
    "monthlyCapMicros": 5000000
  }
}

export function aiDefaultOffers(adminLocale: string | undefined): AiDefaultOffers {
  return OFFERS[adminLocale === "fr" ? "fr" : "en"]
}
