# Stored personal data

Forms store personal data of visitors in the database of your site, which is at
Convex. This page says what is stored, where, and how you delete it. It is not
legal advice.

## What one message holds

- Every answer of the visitor, with the question as the visitor saw it. For a
  consent: the whole sentence, and whether the visitor agreed.
- The page, or that it came from the main menu, the language and the time.
- The email address that a reply goes to.
- A hash of the internet address (IP), never the address itself. It is the same
  for each message from one address, so treat it as personal data.
- The name and version of the browser, as the browser gives it.
- Whether your notification email was sent.

A file cannot be sent: a form has no input for files.

## Where else it is

- **Your mailbox.** When email is set up, each message is also sent to your
  notification address. The mail service that you use (SMTP or Resend) keeps its
  own records.
- **Backups.** A backup of the database holds the messages that it had on that
  day.
- **The browser of the visitor.** FormulaCMS stores nothing of a form there. The
  browser itself can remember what was typed, to offer it in another form.

## How long it stays

FormulaCMS never deletes a message by itself. It stays until you delete it in
**Inbox**. Say in your privacy page how long you keep messages, and delete the
older ones.

## Show, correct or delete the data of one person

1. Open **Inbox** and search for the whole email address. The search finds
   the messages of all your forms in which this is the address that a reply goes
   to, also the old ones of the Contact form. It does not look in the other
   answers. So it does not find an address in a message text, one in a second
   email input, or a message of a form without an email input. Read those by the
   filter of the form.
2. Open each message to read all its answers.
3. Delete the message there. This also deletes what the site still holds of its
   emails. Delete the copy in your mailbox yourself.

When you delete a block or a page, the messages of its form stay. In the filter
of the Inbox, a form has "(deleted)" after its name only when its block is no
longer in the site. A form that stands on no page any more, while its block is
still in the site, stays in the filter under its usual name.

## Ask for consent

Use the kind `consent` for a sentence that a visitor agrees to, see
[Make a form by hand](content-model-authoring.md#make-a-form-by-hand). Its box
is always empty at first. AI never writes or translates the sentence, so write
it yourself in each language. Before the visitor of a page in one language can
agree, that language needs its own sentence: Publish asks you for it.
