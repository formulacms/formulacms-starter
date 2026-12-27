import { createTranslator } from "next-intl"
import { expect, it } from "vitest"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import { pastedHtml } from "./react-paste"

// Real case: a section whose picture is a part of another file, with a button that only a script serves.
it("names what the reader left out in the order of the paste, and leaves an HTML paste as it is", () => {
  const given = pastedHtml(`import { Photo } from "./Photo"
export default () => <section className="p-4">
  <button aria-label="Open menu" aria-expanded="false"><svg viewBox="0 0 9 9"><path d="M1 1h2" /></svg></button>
  <Photo src="/pier.jpg" alt="At the pier" />
</section>`)
  if (!given.ok) throw new Error(given.reason)
  expect(given.react!.lost.map(({ key, value }) => [key, value])).toEqual([["script-button", "Open menu"], ["picture-part", "Photo"]])
  const html = '\n<section class="p-4"><p>{name}</p></section>\n'
  expect(pastedHtml(html)).toEqual({ ok: true, html })
})

it("says in both languages which values are missing, and which line cannot be read", () => {
  const says = (paste: string) => {
    const given = pastedHtml(paste)
    if (given.ok || given.reasonInfo.key !== "code.valuesElsewhere" && given.reasonInfo.key !== "code.unreadLine") throw new Error("another answer")
    const { key, values } = given.reasonInfo
    return [given.reason, ...([["en", en], ["fr", fr]] as const).map(([locale, messages]) =>
      createTranslator({ locale, messages: messages as typeof en, namespace: "blocks.create" })(key, values as never))]
  }
  const sentence = "The following values of Offer come from another file: title, rows. Copy the lines <Offer … /> from that file, then press Paste to add them below."
  expect(says("export const Offer = ({ title, rows }) => <p>{title} {rows}</p>")).toEqual([sentence, sentence,
    "Les valeurs suivantes de Offer viennent d’un autre fichier : title, rows. Copiez-y les lignes <Offer … />, puis appuyez sur Coller pour les ajouter dessous."])
  const line = "FormulaCMS can't read the code on line 2. Paste the HTML version of this section instead."
  expect(says("export default () =>\n  <p>{load()}</p>")).toEqual([line, line,
    "FormulaCMS ne peut pas lire le code à la ligne 2. Collez plutôt la version HTML de cette section."])
})
