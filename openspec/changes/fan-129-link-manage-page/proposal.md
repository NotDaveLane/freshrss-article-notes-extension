# Link the extension's Manage page to the notes settings (FAN-129)

## Why
Configuration → Extensions → ArticleNotes only showed the CORS field, under a legend and a label that both read "Allowed
client origins". Users opening the extension's own configuration did not find the label and API settings, which live on
"Article notes settings".

## What Changes
- A paragraph above the form links to "Article notes settings" and "My notes".
- The legend reads "Web clients (advanced)"; the field keeps the label "Allowed client origins".

## Impact
- `configure.phtml`, `i18n/en/ext.php`; e2e `cors.spec.ts`; README, CHANGELOG.
