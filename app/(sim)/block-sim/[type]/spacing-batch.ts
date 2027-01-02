import type { ClassTweakOperation } from "@/lib/blocks/visual-tweak/class-operations"

/** One element+axis spacing edit in a Save batch. */
export type SpacingBatchEdit = ClassTweakOperation

export type SpacingBatchRowResult = {
  id: string
  status: "applied" | "skipped"
  reason?: string
}

export function spacingBatchEditId(edit: SpacingBatchEdit): string {
  return JSON.stringify([edit.target, edit.scope, edit.group])
}

/** These three messages name spacing. A batch with a text size or a colour gets the
 *  message that fits every kind of change. */
export function saveErrorCode(code: string | undefined, edits: readonly SpacingBatchEdit[]) {
  const namesSpacing = ["unsafe-spacing", "operation-conflict", "overlapping-spans"].includes(code ?? "")
  return namesSpacing && edits.some((edit) => /^(?:typography|colour|theme):/.test(edit.group)) ? "merge-conflict" : code
}

export function appearanceError(intent: "save" | "undo", code: string | undefined, locale: string): string {
  const fr = locale === "fr"
  switch (code) {
    case "place":
      return fr ? "Les modifications de blocs sont indisponibles sur ce site. Contactez votre développeur." : "Block editing is unavailable on this site. Ask your developer for help."
    case "busy":
      return fr ? "Une autre modification est en cours. Attendez qu’elle se termine, puis réessayez." : "Another block change is in progress. Wait for it to finish, then try again."
    case "pending":
      return fr ? "Une modification précédente s’est interrompue. Demandez à votre développeur de la vérifier avant de réessayer." : "An earlier block change stopped before it finished. Ask your developer to check it before trying again."
    case "archived":
      return fr ? "Ce bloc est archivé. Restaurez-le d’abord." : "This block is archived. Restore it first."
    case "owner":
      return fr ? "Seul le propriétaire du site peut modifier ce bloc. Connectez-vous avec le compte propriétaire." : "Only the site owner can change this block. Sign in with the owner account."
    case "local-only":
      return fr ? "Ce bloc peut être modifié depuis votre site local. Ouvrez-y l’éditeur de blocs." : "This block can be changed on your local site. Open the block editor there."
    case "hash-mismatch":
    case "loc-stale":
    case "tag-mismatch":
    case "expected-mismatch":
    case "invalid-operation":
      return intent === "undo"
        ? fr ? "Impossible d’annuler l’enregistrement, car le bloc a changé depuis." : "The save cannot be undone because the block has changed since then."
        : fr ? "Cette modification non enregistrée ne correspond plus au bloc. Abandonnez-la, puis refaites la modification." : "This unsaved change no longer matches the block. Discard it, then make the change again."
    case "unsafe-spacing":
      return fr ? "Cette modification de l’espacement pourrait toucher d’autres tailles d’écran. Abandonnez-la ou demandez l’aide de votre développeur." : "This spacing change could affect other screen sizes. Discard it or ask your developer for help."
    case "operation-conflict":
      return fr ? "Des modifications d’espacement se contredisent. Abandonnez-les, puis réessayez." : "Some spacing changes conflict. Discard them, then try again."
    case "overlapping-spans":
      return fr ? "Ces modifications d’espacement se chevauchent et ne peuvent pas être enregistrées ensemble. Abandonnez-les ou demandez l’aide de votre développeur." : "These spacing changes overlap and cannot be saved together. Discard them or ask your developer for help."
    case "renderer-lint":
      return fr ? "Cette modification ne peut pas être enregistrée car elle rendrait le bloc incorrect. Abandonnez-la ou demandez l’aide de votre développeur." : "This change cannot be saved because it would make the block invalid. Discard it or ask your developer for help."
    case "merge-conflict":
      return fr ? "Cette modification ne peut pas être combinée avec l’apparence existante du bloc. Abandonnez-la ou demandez l’aide de votre développeur." : "This change cannot be combined with the block’s existing appearance. Discard it or ask your developer for help."
    case "postcondition-mismatch":
      return fr ? "La modification n’a pas produit le résultat attendu. Abandonnez-la ou demandez l’aide de votre développeur." : "The change did not produce the expected result. Discard it or ask your developer for help."
    case "checkpoint-missing":
    case "invalid-checkpoint":
      return fr ? "La version précédente du bloc est indisponible. Rechargez la page pour voir la version actuelle." : "The previous version of this block is unavailable. Reload the page to see the current version."
    case "invalid-sample":
      return fr ? "Un exemple ne peut pas être enregistré tel quel. Abandonnez la modification, puis modifiez le texte de nouveau." : "A sample cannot be saved as written. Discard the change, then edit the text again."
    case "no-change":
      return fr ? "Aucune modification à enregistrer. Modifiez un champ, puis réessayez." : "There are no changes to save. Edit a field and try again."
    default:
      return intent === "undo"
        ? fr ? "Impossible d’annuler les modifications enregistrées. Rechargez la page avant de réessayer." : "Saved changes could not be undone. Reload the page before trying again."
        : fr ? "Impossible d’enregistrer les modifications. Rechargez la page avant de réessayer." : "Your changes could not be saved. Reload the page before trying again."
  }
}
