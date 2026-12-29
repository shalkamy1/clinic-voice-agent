# Design rules

The owner's first priority is that the interface must not look AI-generated. These rules are decided. `docs/design/sample.html` shows them on the schedule: open it and match its quality. The sample sets the look, not the code or the data.

## The idea

A clinic's appointment book on the front desk, with each doctor's enamel nameplate above their column. The book is the screen. Everything else stays quiet.

- **Character:** orderly, familiar, quick to read while a patient is standing in front of you.
- **The one bright thing:** the doctors' nameplates. Blue enamel, white letters, a thin inner line. Use them only where a doctor is named as a heading, never as decoration.

## Fonts

| Use | Font | Sizes |
| --- | --- | --- |
| Everything that is read | Vazirmatn 400, 500 (600 rarely) | 15 body, 14 secondary, 13 smallest |
| Page title, section titles, clinic name, nameplates | Beiruti 600 | 30, 21, 20 |

- Load both with `next/font` so they are served by the site. Include the Latin letters for the English results page.
- Letter spacing on Arabic is always 0. Line height is 1.5 to 1.6 for text and 1.3 for titles.
- Digits are 0 to 9 everywhere, with `tabular-nums`. The one exception is the browser's own calendar popup, which we cannot style. Phone numbers go in `<bdi dir="ltr">`.
- No third font. Beiruti is never used for body text, buttons or form fields.

## Colours

| Name | Value | Only for |
| --- | --- | --- |
| page | `#eef0f1` | page background |
| sheet | `#ffffff` | the book, lists, forms |
| raised | `#f5f6f7` | closed hours, hover on a free time |
| line / line-soft | `#d9dddf` / `#eaedee` | outer edges / lines inside the book |
| ink / ink-2 / ink-3 | `#1b1f22` / `#4a5257` / `#5f686e` | main / secondary / small text |
| enamel | `#1d4079` | nameplates, links, the "booked by phone" mark, keyboard focus |
| enamel-soft | `#e6ecf5` | the selected appointment |
| alarm | `#b3261e` | possible emergencies, and errors. Nothing else |
| ok | `#23694a` | a saved or finished state, as text |

- The main button is `ink` with white text, not blue. One per screen.
- Never give each doctor, service or status its own colour. Position and words say it.
- Colour never carries a meaning alone: add a word or an icon.
- No gradients, glows, tinted shadows, glass, or background patterns. Light theme only in version 1.

## Cards

A card is allowed only when its content is one separate thing that could be moved elsewhere on its own. On the schedule there are three boxes in total: the book, the emergency, and the callback list.

- Rows in a list are divided by a line. They are not separate cards.
- An appointment is an entry written in the book, not a coloured block. No coloured stripe on its edge.
- No row of number cards. Totals are one plain sentence, such as "11 ميعاد، والدور الجاي 5:30". The totals page uses a simple table.
- Never a card inside a card.
- Corners: 12 for the boxes, 8 for buttons and fields, 6 for nameplates, 4 for small marks. No pills.
- A 1px line marks the edge. No shadow, except on something that floats, such as an open menu: `0 8px 24px rgb(0 0 0 / .1)`.

## Layout

- Spacing steps: 4, 8, 12, 16, 20, 24, 32, 48. Rows of the book are at least 56 high, and grow only when a long name needs it.
- Header at the top with text links. No sidebar with icons.
- The book takes the width. Callbacks sit in a 336 column at the end side.
- **On phones:** emergencies come first, then the schedule for one doctor at a time, then the other callbacks. Touch targets are at least 44. No sideways scrolling.
- Use logical properties (`ms`, `pe`, `start`, `text-start`), never left and right. Arrows that show direction are mirrored.

## Behaviour

- Clicking a free time opens the form with the doctor, day and time already filled in. On touch screens and on keyboard focus, a free time shows the word "احجز". It must not depend on hover.
- A new booking made by phone appears in its place with `enamel-soft` that fades once over 2 seconds. Nothing else moves by itself. Respect reduced motion.
- Cancelling asks once and names what will be cancelled: "إلغاء ميعاد هدى مصطفى، 4:30؟"
- While loading, show the empty lines of the book, not shimmering blocks.
- Every empty state says what is empty and what to do next, in one sentence, with no drawing.
- An error says what happened and how to fix it, next to the field that caused it.

## Words

- Simple Egyptian Arabic, the way a receptionist speaks: "ميعاد", "مستنيين مكالمة", "كلمه دلوقتي".
- No emoji, exclamation marks, greetings, slogans or the words "ذكي", "ثوري" and "مدعوم بالذكاء الاصطناعي".
- Buttons name the action: "احجز الميعاد", not "تأكيد" or "إرسال".

## Icons

Lucide, 18px, 1.5 line, in the text colour. Use one only where it is faster to read than a word. No icons in circles or tinted squares, and none beside titles.

## Start page and results page

- The start page explains the demo in a few lines, with one button, and shows the real schedule under it. No three-column feature row, no large slogan, no statistics, no testimonials.
- The results page is a plain report: tables and sentences. Until something is measured, it says so.

## Review: reject the screen if any of these is true

1. Change the clinic's name to any other product's, and the screen still fits.
2. There is a card, icon, colour or label that can be removed with nothing lost.
3. Two boxes of the same size sit side by side with the same kind of content for looks.
4. A value on the screen (colour, size, corner, spacing) is not in this file.
5. Arabic text is clipped, letter-spaced, left-aligned, or reads like a translation.
6. It was not looked at in a real browser at 390, 768 and 1440 wide, with long names, an empty day and a full day.

Some rules are adapted from unslop by Damir Sokolovsky (@heydamir), CC BY 4.0.
