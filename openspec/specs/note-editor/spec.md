# note-editor

## Purpose

Add, view, edit and delete the note of an article from the reading views.

## Requirements

### Requirement: Note display

The extension SHALL append the signed-in user's note to an article's content when the article has a live note, as a block
titled "Your note" containing the note as escaped text with line breaks preserved and the last-updated time in FreshRSS's
date format. Articles without a note, or whose note was deleted, SHALL be left untouched.

#### Scenario: Date format
- **WHEN** a note block or the Notes page shows a date
- **THEN** it is written with `timestamptodate()` (e.g. "23 October 2026 at 01:14"; group dates on the Notes page without the time) and the `datetime` attribute stays machine-readable

#### Scenario: Note with markup
- **WHEN** an article's note is `<script>alert(1)</script>` followed by a second line
- **THEN** the block shows the characters literally, the line break is rendered, and no element is created from the text

#### Scenario: Deleted note
- **WHEN** the note of an article was deleted
- **THEN** the article is displayed without a note block

### Requirement: Note block readability

The note block SHALL be drawn on the article's own background with the theme's own text colour (no theme overlay
variable such as `--frss-background-color-transparent`, no reduced opacity), so that its title, text and last-updated
line keep a contrast of at least 4.5:1 in FreshRSS's bundled light and dark themes, at rest and on hover.

#### Scenario: Readable in every theme
- **WHEN** a note is saved while the user's theme is Origine (light or dark colour scheme), Alternative Dark, Dark, Nord
  or Ansum
- **THEN** the block's title, text and "Last updated" line have a contrast of at least 4.5:1 against the block's rendered
  background, at rest and on hover

### Requirement: Note editor

Every article SHALL offer a "Note" action alongside FreshRSS's article actions that opens an inline editor with a labeled
textarea, Save and Cancel buttons, a Delete button when a note exists, and a counter of characters used against the
20,000-character limit. It SHALL work in the normal, reading and global views and for articles loaded after the page
(infinite scroll), and SHALL use FreshRSS theme colours so it fits the dark themes and small screens.

#### Scenario: Add, edit and delete
- **WHEN** a user saves a note, reloads, edits it and then deletes it
- **THEN** each step is reflected immediately in the note block and persists after reloading

#### Scenario: Dynamically loaded article
- **WHEN** more articles are loaded into the stream
- **THEN** their "Note" action works without reloading the page

### Requirement: Over-limit explanation and status announcements

The editor SHALL show a visible message stating by how many characters the note exceeds the limit while it is over
20,000 characters, linked to the textarea through `aria-describedby` and hidden once the text is short enough. Saving or
deleting a note SHALL be announced through a polite `role="status"` element that outlives the editor.

#### Scenario: Note over the limit
- **WHEN** a user enters 20,050 characters
- **THEN** "The note is 50 characters too long. Shorten it to save." is shown, Save is disabled, and the message disappears when the text is shortened

#### Scenario: Save and delete announced
- **WHEN** a note is saved or deleted
- **THEN** a `role="status"` element reads "Note saved." or "Note deleted."

### Requirement: Empty Save gives feedback

Pressing Save with a blank note SHALL NOT close the editor silently. Without an existing note it SHALL keep the editor open, make no request, show "Write something to save, or use Cancel to close." in the error message and focus the textarea. With an existing note it SHALL ask the same confirmation as Delete and, once confirmed, delete the note and announce "Note deleted.".

#### Scenario: Empty Save on a new note
- **WHEN** a user presses Save with a blank textarea and no note
- **THEN** the editor stays open, the message is shown, the textarea has focus and nothing is posted

#### Scenario: Empty Save on an existing note
- **WHEN** a user empties an existing note and presses Save
- **THEN** the Delete confirmation appears; on confirming the note is deleted and "Note deleted." is announced

### Requirement: Highlight hint in the editor

While the article has no highlight, the note editor SHALL show a help line telling the user to select text in the article
to highlight it, referenced from the textarea by `aria-describedby`. It SHALL NOT be shown when the article already has a
highlight.

#### Scenario: Article without highlights
- **WHEN** the user opens the note editor on an article without highlights
- **THEN** the hint "Tip: select text in the article to highlight it." is shown and described by the textarea

#### Scenario: Article with a highlight
- **WHEN** the user opens the note editor on an article that has a highlight
- **THEN** no hint is shown

### Requirement: Footer Note action

The "Note" action in the article footer SHALL show an icon before its label, like FreshRSS's other footer items, keep at
least 8px between itself and the article date, be at least 44x44 px on touch screens and narrow viewports, and indicate
when the article already has a note (bold label, filled icon, an "Edit your note on this article" title instead of "Add a
note to this article"). The indicator SHALL follow saving and deleting the note without reloading the page.

#### Scenario: Spacing and tap target
- **WHEN** an article is shown at 1440x900 or 390x844
- **THEN** the Note action has an icon hidden from assistive technology, keeps the accessible name "Note", is at least 8px
  away from the date, and at 390x844 is at least 44x44 px

#### Scenario: Bar fits a phone
- **WHEN** an article is open at 390x844 or 360x844, with and without a saved note
- **THEN** the page does not scroll horizontally, no footer item extends past the viewport, the Note action shows only its
  icon (its "Note" label stays available to assistive technology) as a target of at least 44x44 px, and the date shrinks
  with an ellipsis rather than pushing items off screen

#### Scenario: Note indicator
- **WHEN** the user saves a note on an article, reloads, and then deletes the note
- **THEN** the Note action is marked as having a note after saving and after reloading, and is unmarked after deleting

### Requirement: Edit from the note block

Clicking or tapping an existing note block SHALL open the same editor as the "Note" action, both under the article and
inside the Annotations panel, unless the click ends a text selection inside the block.

#### Scenario: Open the editor from the note
- **WHEN** a user clicks or taps an existing note block, under the article or inside the Annotations panel, on a desktop or
  mobile screen
- **THEN** the editor opens prefilled with the note and focused, saving updates the block, and the "Note" action keeps
  opening and closing the editor as before

#### Scenario: Selecting text in the note
- **WHEN** a user selects text inside the note block
- **THEN** the editor does not open, so the text can be copied

### Requirement: Editor placement

The note editor SHALL open in place of the article's note block, which is hidden while the editor is open and shown
again (updated after Save) when it closes; without a note it SHALL open above the Annotations panel, or at the end of the
article text when there is no panel. It SHALL be scrolled into view when opened and its edges SHALL line up with the
article text column.

#### Scenario: Editing an existing note
- **WHEN** a user opens the editor on an article with a note and highlights, from the "Note" action or the note block, at
  1440x900 or 390x844
- **THEN** the editor is in the viewport where the note block was, the note text is shown once (in the textarea), and
  its edges line up with the article text

#### Scenario: Closing the editor
- **WHEN** the user presses Cancel or Escape, or saves
- **THEN** the note block is shown again in its place, with the saved text after Save

#### Scenario: Unsaved text kept on Escape
- **WHEN** the user changes the text and closes the editor with Escape or the "Note" action, then reopens it
- **THEN** the typed text is restored with an "Unsaved draft restored." hint

#### Scenario: Cancel with changes
- **WHEN** the user presses Cancel after changing the text
- **THEN** a confirmation asks to discard it, and dismissing it keeps the editor open with the text

#### Scenario: Leaving with unsaved text
- **WHEN** the editor holds unsaved text (or a kept draft) and the user leaves the page
- **THEN** the browser's leave-page prompt appears; with a clean or saved editor it does not

The highlight popover's note field SHALL keep unsaved text when it closes through Escape, Close, a click outside it or
another popover opening, restore it (with the same hint) when that popover reopens, and drop it once the highlight is
saved, deleted or rolled back.

#### Scenario: Popover draft
- **WHEN** the user types in a highlight's note and closes the popover by Escape, Close or clicking elsewhere
- **THEN** reopening that highlight's popover restores the text with the hint

#### Scenario: Article without a note
- **WHEN** a user opens the editor on an article with highlights but no note
- **THEN** the editor opens above the Annotations panel, in the viewport

### Requirement: Editor accessibility

The editor SHALL be keyboard accessible, move focus into the textarea when opened, return focus to the "Note" action when
closed (Save, Cancel, Delete or Escape), and keep typing from triggering FreshRSS keyboard shortcuts.

#### Scenario: Cancel
- **WHEN** the user presses Escape or Cancel in an unchanged editor
- **THEN** the editor closes without saving or asking, and focus returns to the "Note" action

### Requirement: Save and delete endpoints

The controller `FreshExtension_ArticleNotes_Controller` SHALL expose POST actions `save` (parameters `id`, `note`) and
`delete` (parameter `id`) at `?c=ArticleNotes&a=save|delete`. They SHALL refuse requests from signed-out users, non-POST
requests and requests without a valid FreshRSS CSRF token.

#### Scenario: Missing CSRF token
- **WHEN** a signed-in user posts without a valid token
- **THEN** the answer is 403 with the security-token message and nothing is stored

#### Scenario: Signed out
- **WHEN** a signed-out client posts
- **THEN** the answer is 403 and nothing is stored

### Requirement: Endpoint responses

The endpoints SHALL call `NoteService` and answer JSON `{"ok":true,"html":"..."}` (the rendered note block, empty when the
note is gone) or `{"ok":false,"error":"..."}` with a translated message and an HTTP status.

#### Scenario: Note too long
- **WHEN** the note exceeds 20,000 characters
- **THEN** the answer is 422 with an inline-displayable message and nothing is stored

#### Scenario: Unknown article
- **WHEN** the article id does not exist
- **THEN** the answer is 404 with a translated message

#### Scenario: Empty text
- **WHEN** the saved text is empty after trimming
- **THEN** the note is deleted and the answer carries an empty `html`

### Requirement: Editor tap targets on touch
On touch screens and narrow viewports (`(pointer: coarse), (max-width: 40em)`) the note editor's Save, Cancel and Delete buttons SHALL be at least 44×44 CSS pixels; with a fine pointer on a wide viewport they SHALL keep their regular size.

#### Scenario: Editor on a phone
- **WHEN** the user opens the editor of an article with a note at 390×844 with touch
- **THEN** Save, Cancel and Delete each have a bounding box of at least 44×44px and the page does not overflow horizontally

#### Scenario: Editor on desktop
- **WHEN** the user opens the editor at 1440×900 with a mouse
- **THEN** the Save button keeps its 40px height

### Requirement: Script start independent of load order
The extension's scripts SHALL wait until FreshRSS has provided the extension configuration before decorating articles, so every article in the list gets its Note action regardless of the order in which the scripts finish loading.

#### Scenario: FreshRSS main script loads late
- **WHEN** `main.js` finishes after the extension script has executed
- **THEN** every `.flux` article has a Note action once the page has loaded

#### Scenario: Extension script loads late
- **WHEN** the extension script finishes after `main.js`
- **THEN** every `.flux` article has a Note action once the page has loaded

### Requirement: Editor clear of FreshRSS's bottom navigation
When the note editor opens, its Save and Cancel buttons SHALL be fully visible and not covered by any fixed navigation bar FreshRSS draws over the bottom of the screen (`#nav_entries` in the normal view on phones); where that bar does not cover the article column, as on desktop, placement SHALL be unchanged.

#### Scenario: Opening the editor near the bottom of a phone screen
- **WHEN** the user taps "Note" at 390×844 with touch while the article's action bar is about 110px above the bottom of the screen
- **THEN** the page scrolls so that Save and Cancel are above FreshRSS's bottom navigation bar, and tapping their centre reaches the button itself

#### Scenario: Opening the editor on desktop
- **WHEN** the user opens the editor at 1440×900
- **THEN** it is scrolled into view as before, the navigation under the sidebar not counting

### Requirement: Notes page link in the note block

The note block SHALL end with an actions row holding its "Edit" button and an "All my notes" link to the Notes page (`?c=ArticleNotes&a=notes`), with the same
`a.articlenotes-notes-link` markup and styling as the Annotations panel's link, both when the page is rendered and after
the note is saved in the editor. Inside the Annotations panel the block's link SHALL be hidden, so the panel shows its own
link only once.

#### Scenario: Note-only article
- **WHEN** an article with a note and no highlights is shown in the normal or reading view, on a desktop or mobile screen
- **THEN** its note block shows an "All my notes" link to the Notes page, without horizontal overflow

#### Scenario: Article with highlights
- **WHEN** an article with a note and highlights is shown
- **THEN** the Annotations panel shows exactly one visible "All my notes" link

### Requirement: The note block link does not open the editor

Clicking the note block's "All my notes" link SHALL navigate to the Notes page without opening the note editor; clicking
elsewhere in the block SHALL still open the editor.

#### Scenario: Following the link
- **WHEN** a user clicks the block's title, cancels the editor, then clicks the block's "All my notes" link
- **THEN** the title opens the editor, and the link opens the Notes page without opening it

### Requirement: Note Edit button

The note block SHALL show a visible, translated "Edit" button (`button.articlenotes-note-edit`, next to the "All my notes"
link, at least 44 px tall on touch screens) that opens the editor on click, tap, Enter or Space. When the editor was opened
from it and the block is still there afterwards (Cancel, Escape), focus SHALL return to that button. The block itself is not
focusable.

#### Scenario: Keyboard on the note's Edit button
- **WHEN** the user focuses the note block's "Edit" button and presses Enter or Space
- **THEN** the editor opens with focus in the textarea, and Escape closes it and moves focus back to the "Edit" button

#### Scenario: Visible Edit button
- **WHEN** an article with a saved note is shown (normal, reading or global view, or inside the Annotations panel)
- **THEN** the note block shows an "Edit" button that opens the editor prefilled with the note

### Requirement: Collapsed article rows mark annotated articles

The normal view SHALL show a non-interactive mark in the collapsed row of every article that has a note or highlights, and
no mark on other rows. The server SHALL emit a hidden `articlenotes-marker` element (`data-note`, `data-highlights`) in the
article content, counting highlights with one query per request. The mark SHALL be labelled for screen readers ("Has a note",
"1 highlight", "N highlights") and SHALL follow saves and deletes of the note and of highlights without a reload.

#### Scenario: Annotated article listed
- **WHEN** the article list renders an article with a note and one highlight
- **THEN** its row header contains a mark labelled "Has a note, 1 highlight", and rows of other articles have none

#### Scenario: Annotations removed
- **WHEN** the user deletes the note and all highlights of an article
- **THEN** the mark disappears from its row, without a reload for edits made in the page
