## ADDED Requirements

### Requirement: No duplicate highlight for a repeated selection

When the selection's quote and position match a live highlight of the same article, the selection toolbar's Highlight, colour and Add note actions SHALL open that highlight's popover and MUST NOT create another highlight. Overlapping but different passages SHALL still be created.

#### Scenario: Selecting a highlighted passage again
- **GIVEN** a passage is highlighted
- **WHEN** the reader selects exactly that passage and presses Add note
- **THEN** the existing highlight's popover opens
- **AND** the Annotations panel and the Notes page still list one entry

#### Scenario: Overlapping passage
- **WHEN** the reader selects a passage that only overlaps a highlight
- **THEN** a new highlight is created
