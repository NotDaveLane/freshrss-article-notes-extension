## ADDED Requirements

### Requirement: Configure page points to the per-user pages

The extension's configure page SHALL link, above its form, to the per-user "Article notes settings"
(`?c=ArticleNotes&a=settings`) and "My notes" (`?c=ArticleNotes&a=notes`) pages, and its form SHALL carry the legend "Web
clients (advanced)", distinct from the field's label "Allowed client origins".

#### Scenario: Links to the per-user pages
- **WHEN** an administrator opens the configure page, on a desktop or mobile screen
- **THEN** the links to "Article notes settings" and "My notes" are visible, the legend reads "Web clients (advanced)" and
  the field's label "Allowed client origins", and nothing overflows the page width

#### Scenario: Following the settings link
- **WHEN** the administrator follows "Article notes settings"
- **THEN** the settings page opens with the heading "Article notes settings"
