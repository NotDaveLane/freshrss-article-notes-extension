## ADDED Requirements

### Requirement: Empty Save gives feedback

Pressing Save with a blank note SHALL NOT close the editor silently: without an existing note it SHALL keep the editor open, post nothing, show an error and focus the textarea; with an existing note it SHALL ask the Delete confirmation and then delete the note, announcing "Note deleted.".

#### Scenario: Empty Save on a new note
- **WHEN** a user presses Save with a blank textarea and no note
- **THEN** the editor stays open with the message and nothing is posted

#### Scenario: Empty Save on an existing note
- **WHEN** a user empties an existing note and presses Save
- **THEN** the Delete confirmation appears and a confirmed save announces "Note deleted."
