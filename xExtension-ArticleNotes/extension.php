<?php

declare(strict_types=1);

require_once __DIR__ . '/AnnotatedTarget.php';
require_once __DIR__ . '/AnnotatedTargets.php';
require_once __DIR__ . '/Api.php';
require_once __DIR__ . '/ApiException.php';
require_once __DIR__ . '/ApiRequest.php';
require_once __DIR__ . '/ApiResponse.php';
require_once __DIR__ . '/ArticleSnapshot.php';
require_once __DIR__ . '/Cors.php';
require_once __DIR__ . '/Highlight.php';
require_once __DIR__ . '/HighlightDAO.php';
require_once __DIR__ . '/HighlightException.php';
require_once __DIR__ . '/HighlightService.php';
require_once __DIR__ . '/InvalidParameterException.php';
require_once __DIR__ . '/LabelApplier.php';
require_once __DIR__ . '/Migration.php';
require_once __DIR__ . '/Migrator.php';
require_once __DIR__ . '/Note.php';
require_once __DIR__ . '/NoteBlock.php';
require_once __DIR__ . '/NoteDAO.php';
require_once __DIR__ . '/NoteException.php';
require_once __DIR__ . '/NoteService.php';
require_once __DIR__ . '/NotesBrowser.php';
require_once __DIR__ . '/NotesExport.php';
require_once __DIR__ . '/NotesFilter.php';
require_once __DIR__ . '/NotesGroup.php';
require_once __DIR__ . '/NotesPage.php';
require_once __DIR__ . '/Settings.php';
require_once __DIR__ . '/Storage.php';
require_once __DIR__ . '/UrlIndex.php';
require_once __DIR__ . '/UrlLookup.php';
require_once __DIR__ . '/UrlMatch.php';
require_once __DIR__ . '/UrlNormalizer.php';
require_once __DIR__ . '/WebAnnotation.php';

final class ArticleNotesExtension extends Minz_Extension {
	public const MIN_FRESHRSS_VERSION = '1.27.0';
	/** Articles indexed per user maintenance run. */
	private const MAINTENANCE_INDEX_BATCH = 2000;
	private const SCHEMA_VERSION_KEY = 'schema_version';
	private const ALLOWED_ORIGINS_KEY = 'allowed_origins';
	private const PENDING_ORIGINS_KEY = 'articlenotes_pending_origins';

	/** @var array{text: string, invalid: list<string>}|null|false false until read from the session */
	private array|null|false $pendingOrigins = false;

	/** @var array<string,bool> per-request memo: user => migrated successfully */
	private array $migrated = [];
	/** @var array<string,int>|null live highlight counts by article id, loaded on first use */
	private ?array $highlightCounts = null;

	#[\Override]
	public function init(): void {
		parent::init();

		$this->registerTranslates();
		$this->registerController('ArticleNotes');
		$this->registerViews();
		Minz_View::appendStyle($this->getFileUrl('article-notes.css'));
		Minz_View::appendScript($this->getFileUrl('viewport.js'));
		Minz_View::appendScript($this->getFileUrl('article-notes.js'));
		Minz_View::appendScript($this->getFileUrl('highlights.js'));
		$this->registerHooks(FRESHRSS_VERSION);
	}

	public static function isSupportedFreshRss(string $version): bool {
		return version_compare($version, self::MIN_FRESHRSS_VERSION, '>=');
	}

	/**
	 * Hooks are registered by name: FreshRSS 1.27 has no `Minz_HookType` enum, and newer versions map the
	 * names to its cases.
	 */
	public function registerHooks(string $freshrssVersion): void {
		$this->registerHook('freshrss_user_maintenance', [$this, 'maintain']);
		$this->registerHook('entry_before_update', [$this, 'entryBeforeUpdate']);
		$this->registerHook('entry_before_display', [$this, 'appendNote']);
		$this->registerHook('js_vars', [$this, 'jsVars']);
		$this->registerHook('menu_configuration_entry', [$this, 'menuEntry']);
		if (self::isSupportedFreshRss($freshrssVersion)) {
			$this->registerHook('api_misc', [$this, 'handleApi']);
		} else {
			Minz_Log::warning('ArticleNotes requires FreshRSS ' . self::MIN_FRESHRSS_VERSION . ' or newer (running '
				. $freshrssVersion . '): the API endpoint is disabled.');
		}
	}

	/**
	 * User maintenance (after FreshRSS refreshed the feeds, and from `cli/actualize-user.php`): migrates the user's
	 * schema, then keeps the URL index current. FreshRSS renumbers new articles when it commits them, so they cannot
	 * be indexed from the `entry_before_add` hook: this indexes them once they are stored.
	 */
	public function maintain(): void {
		if (!$this->ensureSchema()) {
			return;
		}
		try {
			$index = $this->noteService()->urlIndex();
			$index->prune();
			$index->backfill(self::MAINTENANCE_INDEX_BATCH);
		} catch (\Throwable $exception) {
			Minz_Log::error('ArticleNotes cannot update the URL index: ' . $exception->getMessage());
		}
	}

	/** An updated article may have a new link: its index rows are dropped and rebuilt by the next {@see maintain()}. */
	public function entryBeforeUpdate(FreshRSS_Entry $entry): FreshRSS_Entry {
		try {
			if ($this->ensureSchema()) {
				$this->noteService()->urlIndex()->forgetByGuid($entry->feedId(), $entry->guid());
			}
		} catch (\Throwable $exception) {
			Minz_Log::error('ArticleNotes cannot update the URL index of an article: ' . $exception->getMessage());
		}
		return $entry;
	}

	/** The entries of the Configuration menu that lead to the user's settings page and to the Notes page. */
	public function menuEntry(): string {
		$entries = '';
		foreach (['notes' => 'notes', 'settings' => 'settings'] as $action => $key) {
			$active = Minz_Request::controllerName() === 'ArticleNotes' && Minz_Request::actionName() === $action;
			$entries .= '<li class="item' . ($active ? ' active' : '') . '"><a href="'
				. Minz_Url::display(['c' => 'ArticleNotes', 'a' => $action]) . '">'
				. htmlspecialchars(_t('ext.article_notes.' . $key . '.menu'), ENT_QUOTES, 'UTF-8') . '</a></li>';
		}
		return $entries;
	}

	/** The current user's settings. */
	public function settings(): ArticleNotes\Settings {
		return new ArticleNotes\Settings(
			fn (string $key): mixed => $this->getUserConfigurationValue($key),
			$this->setUserValue(...),
		);
	}

	/** The id of the current user's annotation label, null when the label is off or has not been created yet. */
	public function annotatedLabelId(): ?int {
		$settings = $this->settings();
		if (!$settings->labelEnabled()) {
			return null;
		}
		return FreshRSS_Factory::createTagDao()->searchByName($settings->labelName())?->id();
	}

	/**
	 * The (HTML-escaped) URL of the label's article list with read articles shown: FreshRSS's sidebar hides labels without
	 * unread articles, and annotated articles are nearly always read. Null when there is no label to show.
	 */
	public function annotatedLabelUrl(): ?string {
		$id = $this->annotatedLabelId();
		return $id === null ? null : Minz_Url::display(['c' => 'index', 'a' => 'normal', 'params' => [
			'get' => 't_' . $id, 'state' => (string)FreshRSS_Entry::STATE_ALL]]);
	}

	/**
	 * Stores one value of the current user's extension configuration, on every supported FreshRSS version.
	 *
	 * @param non-empty-string $key
	 */
	private function setUserValue(string $key, mixed $value): void {
		if (is_callable([$this, 'setUserConfigurationValue'])) {	// recent FreshRSS
			$this->setUserConfigurationValue($key, $value);
		} else {
			$this->setUserValueLegacy($key, $value);
		}
	}

	/** {@see setUserValue()} for FreshRSS versions without `setUserConfigurationValue()` (1.27, 1.28). */
	private function setUserValueLegacy(string $key, mixed $value): void {
		$configuration = $this->getUserConfiguration();
		$configuration[$key] = $value;
		$this->setUserConfiguration($configuration);
	}

	/** The URL of the notes API of this instance. */
	public static function apiUrl(): string {
		return rtrim(FreshRSS_Context::systemConf()->base_url, '/') . '/api/misc.php/ArticleNotes/';
	}

	/** The URL of the API's OpenAPI document, which needs no credentials. */
	public static function openApiUrl(): string {
		return self::apiUrl() . 'v1/openapi.json';
	}

	/**
	 * Why the API would refuse the current user, for the settings page: API access disabled on the instance, no API password.
	 *
	 * @return list<string> translated messages, empty when the API can be used
	 */
	public static function apiProblems(): array {
		$problems = [];
		if (!FreshRSS_Context::systemConf()->api_enabled) {
			$problems[] = _t('ext.article_notes.settings.api_disabled');
		}
		if (FreshRSS_Context::userConf()->apiPasswordHash === '') {
			$problems[] = _t('ext.article_notes.settings.api_no_password');
		}
		return $problems;
	}

	/** Answers `p/api/misc.php/ArticleNotes/...` (ApiMisc hook, FreshRSS >= 1.27.0). */
	public function handleApi(): void {
		$request = ArticleNotes\ApiRequest::fromGlobals($this->getName());
		$this->api()->handle($request)->send($request->method !== 'HEAD');
	}

	/** The notes API; it authenticates the user itself. */
	public function api(): ArticleNotes\Api {
		return new ArticleNotes\Api($this->getName(), $this->getVersion(), fn (): ArticleNotes\NoteService => $this->noteService(),
			fn (): ArticleNotes\HighlightService => $this->highlightService(), allowedOrigins: $this->allowedOrigins(...),
			openApi: $this->openApiDocument(...));
	}

	/**
	 * The OpenAPI description (`openapi.json`, generated from `docs/openapi.yaml` by `bin/openapi`), with this instance's API
	 * URL as its server.
	 *
	 * @return array<string,mixed>
	 */
	public function openApiDocument(): array {
		$json = file_get_contents(__DIR__ . '/openapi.json');
		$document = $json === false ? null : json_decode($json, false, 512, JSON_THROW_ON_ERROR);
		if (!$document instanceof stdClass) {
			throw new RuntimeException('openapi.json is missing or invalid');
		}
		/** @var array<string,mixed> $document */
		$document = get_object_vars($document);
		$document['servers'] = [['url' => rtrim(self::apiUrl(), '/')]];
		return $document;
	}

	/**
	 * The client origins allowed by the administrator's CORS setting (none by default).
	 *
	 * @return list<string>
	 */
	public function allowedOrigins(): array {
		$stored = $this->getSystemConfigurationValue(self::ALLOWED_ORIGINS_KEY);
		return is_array($stored) ? array_values(array_filter($stored, is_string(...))) : [];
	}

	/** The allowed origins as the text of the setting: one per line. */
	public function allowedOriginsText(): string {
		return implode("\n", $this->allowedOrigins());
	}

	/**
	 * The text and refused lines of a submission that was not saved, handed over by the redirect after it (shown once).
	 *
	 * @return array{text: string, invalid: list<string>}|null
	 */
	public function pendingOrigins(): ?array {
		if ($this->pendingOrigins === false) {
			$pending = $_SESSION[self::PENDING_ORIGINS_KEY] ?? null;	// Minz_Session::param() is deprecated; 1.27 lacks the typed getters
			Minz_Session::_param(self::PENDING_ORIGINS_KEY);
			$this->pendingOrigins = null;
			if (is_array($pending) && is_string($pending['text'] ?? null) && is_array($pending['invalid'] ?? null)) {
				$this->pendingOrigins = [
					'text' => $pending['text'],
					'invalid' => array_values(array_filter($pending['invalid'], is_string(...))),
				];
			}
		}
		return $this->pendingOrigins;
	}

	/** What the origins field shows: the refused submission when there is one, else the stored list. */
	public function pendingOriginsText(): string {
		return $this->pendingOrigins()['text'] ?? $this->allowedOriginsText();
	}

	/**
	 * Validates and stores the allowed client origins (one per line). Nothing is stored when a line is not an exact origin.
	 *
	 * @return list<string> the lines refused (wildcards, paths, unknown schemes…); empty when the list was stored
	 */
	public function saveAllowedOrigins(string $text): array {
		$parsed = ArticleNotes\Cors::parse($text);
		if ($parsed['invalid'] === []) {
			$this->setSystemValue(self::ALLOWED_ORIGINS_KEY, $parsed['origins']);
		}
		return $parsed['invalid'];
	}

	/**
	 * The inline error for refused origin lines (HTML: an intro and a list of `<code>` lines). The lines are what the
	 * administrator typed: they are escaped here.
	 *
	 * @param list<string> $invalid
	 */
	public function invalidOriginsMessage(array $invalid): string {
		$items = array_map(static fn (string $line): string => '<li><code>' . htmlspecialchars($line, ENT_QUOTES, 'UTF-8') . '</code></li>', $invalid);
		return htmlspecialchars(_t('ext.article_notes.cors.invalid'), ENT_QUOTES, 'UTF-8') . '<ul>' . implode('', $items) . '</ul>';
	}

	/**
	 * Stores one value of the extension's system configuration, on every supported FreshRSS version.
	 *
	 * @param non-empty-string $key
	 */
	private function setSystemValue(string $key, mixed $value): void {
		if (is_callable([$this, 'setSystemConfigurationValue'])) {	// FreshRSS 1.26+
			$this->setSystemConfigurationValue($key, $value);
		} else {
			$this->setSystemValueLegacy($key, $value);
		}
	}

	/** {@see setSystemValue()} for FreshRSS versions without `setSystemConfigurationValue()`. */
	private function setSystemValueLegacy(string $key, mixed $value): void {
		$configuration = $this->getSystemConfiguration();
		$configuration[$key] = $value;
		$this->setSystemConfiguration($configuration);
	}

	/**
	 * Handles the administrator's configure page (Configuration → Extensions → ArticleNotes): the allowed client origins.
	 * FreshRSS shows `configure.phtml` to administrators only, and checks the CSRF token of the POST.
	 */
	#[\Override]
	public function handleConfigureAction(): void {
		parent::handleConfigureAction();
		if (!Minz_Request::isPost()) {
			return;
		}
		$text = Minz_Request::paramString('allowed_origins', true);
		$invalid = $this->saveAllowedOrigins($text);
		$back = ['c' => 'extension', 'a' => 'configure', 'params' => ['e' => $this->getName()]];
		if ($invalid === []) {
			Minz_Request::good(_t('ext.article_notes.cors.saved'), $back);
		}
		Minz_Session::_param(self::PENDING_ORIGINS_KEY, ['text' => $text, 'invalid' => $invalid]);
		Minz_Request::forward($back, true);	// the page shows the error inline, next to the field
	}

	/** Appends the user's note, when there is one, to the article content. */
	public function appendNote(FreshRSS_Entry $entry): FreshRSS_Entry {
		if (!FreshRSS_Auth::hasAccess()) {
			return $entry;
		}
		try {
			$note = $this->noteService()->get($entry->id());
		} catch (\Throwable $exception) {
			Minz_Log::error('ArticleNotes cannot load the note of article ' . $entry->id() . ': ' . $exception->getMessage());
			return $entry;
		}
		$highlights = $this->highlightCounts()[$entry->id()] ?? 0;
		if ($note !== null || $highlights > 0) {
			// The marker lets the script flag the collapsed row; it comes before the note block, which ends the content.
			$entry->_content($entry->originalContent()
				. '<span class="articlenotes-marker" data-note="' . ($note !== null ? '1' : '0') . '" data-highlights="' . $highlights
				. '" hidden></span>' . ($note !== null ? ArticleNotes\NoteBlock::html($note) : ''));
		}
		return $entry;
	}

	/**
	 * Live highlight counts by article id, loaded with one query for the whole page of articles.
	 *
	 * @return array<string,int>
	 */
	private function highlightCounts(): array {
		if ($this->highlightCounts === null) {
			try {
				$this->highlightCounts = $this->highlightService()->countsByEntry();
			} catch (\Throwable $exception) {
				Minz_Log::error('ArticleNotes cannot count highlights: ' . $exception->getMessage());
				$this->highlightCounts = [];
			}
		}
		return $this->highlightCounts;
	}

	/**
	 * Settings and translated strings for the editor script (`context.extensions.ArticleNotes`).
	 *
	 * @param array<string,mixed> $vars
	 * @return array<string,mixed>
	 */
	public function jsVars(array $vars): array {
		$vars['ArticleNotes'] = [
			'enabled' => FreshRSS_Auth::hasAccess(),
			'maxLength' => ArticleNotes\NoteService::MAX_LENGTH,
			'saveUrl' => Minz_Url::display(['c' => 'ArticleNotes', 'a' => 'save'], 'php'),
			'deleteUrl' => Minz_Url::display(['c' => 'ArticleNotes', 'a' => 'delete'], 'php'),
			'notesUrl' => Minz_Url::display(['c' => 'ArticleNotes', 'a' => 'notes'], 'php'),
			'highlightsUrl' => Minz_Url::display(['c' => 'ArticleNotes', 'a' => 'highlights'], 'php'),
			'highlightCreateUrl' => Minz_Url::display(['c' => 'ArticleNotes', 'a' => 'highlightCreate'], 'php'),
			'highlightUpdateUrl' => Minz_Url::display(['c' => 'ArticleNotes', 'a' => 'highlightUpdate'], 'php'),
			'highlightDeleteUrl' => Minz_Url::display(['c' => 'ArticleNotes', 'a' => 'highlightDelete'], 'php'),
			'anchoringUrl' => html_entity_decode($this->getFileUrl('anchoring.js'), ENT_QUOTES, 'UTF-8'),
			'colors' => ArticleNotes\Highlight::COLORS,
			'maxQuoteLength' => 2000,
			'i18n' => [
				'markNote' => _t('ext.article_notes.mark.note'),
				'markHighlight' => _t('ext.article_notes.mark.highlight'),
				'markHighlights' => _t('ext.article_notes.mark.highlights'),
				'action' => _t('ext.article_notes.note.action'),
				'actionTitle' => _t('ext.article_notes.note.action_title'),
				'actionTitleEdit' => _t('ext.article_notes.note.action_title_edit'),
				'label' => _t('ext.article_notes.note.label'),
				'save' => _t('ext.article_notes.note.save'),
				'cancel' => _t('ext.article_notes.note.cancel'),
				'delete' => _t('ext.article_notes.note.delete'),
				'confirmDelete' => _t('ext.article_notes.note.confirm_delete'),
				'counter' => _t('ext.article_notes.note.counter'),
				'confirmDiscard' => _t('ext.article_notes.note.confirm_discard'),
				'overLimit' => _t('ext.article_notes.note.over_limit'),
				'overLimitOne' => _t('ext.article_notes.note.over_limit_one'),
				'empty' => _t('ext.article_notes.note.empty'),
				'saved' => _t('ext.article_notes.note.saved'),
				'deleted' => _t('ext.article_notes.note.deleted'),
				'draftRestored' => _t('ext.article_notes.note.draft_restored'),
				'saving' => _t('ext.article_notes.note.saving'),
				'highlightHint' => _t('ext.article_notes.note.highlight_hint'),
				'network' => _t('ext.article_notes.error.network'),
				'highlight' => _t('ext.article_notes.highlight.highlight'),
				'addNote' => _t('ext.article_notes.highlight.add_note'),
				'color' => _t('ext.article_notes.highlight.color'),
				'tooLong' => _t('ext.article_notes.highlight.too_long'),
				'toolbar' => _t('ext.article_notes.highlight.toolbar'),
				'popoverTitle' => _t('ext.article_notes.highlight.popover'),
				'noteLabel' => _t('ext.article_notes.highlight.note_label'),
				'highlightSave' => _t('ext.article_notes.highlight.save'),
				'highlightDelete' => _t('ext.article_notes.highlight.delete'),
				'confirmHighlightDelete' => _t('ext.article_notes.highlight.confirm_delete'),
				'close' => _t('ext.article_notes.highlight.close'),
				'highlightFailed' => _t('ext.article_notes.highlight.failed'),
				'markLabel' => _t('ext.article_notes.highlight.mark_label'),
				'noteIndicator' => _t('ext.article_notes.highlight.has_note'),
				'panelTitle' => _t('ext.article_notes.highlight.panel_title'),
				'listTitle' => _t('ext.article_notes.highlight.list_title'),
				'orphan' => _t('ext.article_notes.highlight.orphan'),
				'jumpTo' => _t('ext.article_notes.highlight.jump_to'),
				'jumpToLabel' => _t('ext.article_notes.highlight.jump_to_label'),
				'edit' => _t('ext.article_notes.highlight.edit'),
				'allMyNotes' => _t('ext.article_notes.notes.all_my_notes'),
				'colorYellow' => _t('ext.article_notes.highlight.color_yellow'),
				'colorGreen' => _t('ext.article_notes.highlight.color_green'),
				'colorBlue' => _t('ext.article_notes.highlight.color_blue'),
				'colorPink' => _t('ext.article_notes.highlight.color_pink'),
				'colorPurple' => _t('ext.article_notes.highlight.color_purple'),
			],
		];
		return $vars;
	}

	/**
	 * Brings the current user's schema up to date. Call before the first use of extension storage in a request;
	 * it is a no-op once the user is migrated.
	 *
	 * @return bool whether the schema is up to date
	 */
	public function ensureSchema(): bool {
		$user = Minz_User::name() ?? '';
		if ($user === '') {
			return false;
		}
		if (!isset($this->migrated[$user])) {
			try {
				$this->migrated[$user] = true;
				$this->migrator($user)->migrate();
			} catch (\Throwable $exception) {
				$this->migrated[$user] = false;
				Minz_Log::error('ArticleNotes migration failed for user ' . $user . ': ' . $exception->getMessage());
			}
		}
		return $this->migrated[$user];
	}

	/** The note service of the current user; it migrates the user's schema before first use. */
	public function noteService(): ArticleNotes\NoteService {
		$user = Minz_User::name() ?? '';
		$service = new ArticleNotes\NoteService($user, $this->ensureSchema(...));
		(new ArticleNotes\LabelApplier($user, $this->settings()))->listen($service);
		return $service;
	}

	/** The highlight service of the current user (it shares the note service's storage and label bookkeeping). */
	public function highlightService(): ArticleNotes\HighlightService {
		$user = Minz_User::name() ?? '';
		$service = new ArticleNotes\HighlightService($user, $this->noteService());
		(new ArticleNotes\LabelApplier($user, $this->settings()))->listenHighlights($service);
		return $service;
	}

	private function migrator(string $user): ArticleNotes\Migrator {
		return new ArticleNotes\Migrator(
			__DIR__ . '/Migrations',
			(new ArticleNotes\Storage($user))->pdo(),
			function (): int {
				$version = $this->getUserConfigurationValue(self::SCHEMA_VERSION_KEY);
				return is_numeric($version) ? (int)$version : 0;
			},
			fn (int $version) => $this->setUserValue(self::SCHEMA_VERSION_KEY, $version),
			DATA_PATH . '/users/' . $user . '/articlenotes-migration.lock',
		);
	}

	/**
	 * Keeps every user's notes and settings: FreshRSS calls uninstall() when an administrator *disables* the extension
	 * (and its "Remove" button only deletes the directory), so it must not destroy data. `cli/delete-data.php` deletes
	 * it on purpose ({@see deleteUserData()}).
	 */
	#[\Override]
	public function uninstall(): bool|string {
		return true;
	}

	/** Permanently deletes one user's ArticleNotes data: the extension's tables and the user's extension settings. */
	public static function deleteUserData(string $user): void {
		(new ArticleNotes\Storage($user))->dropTables();
		$configuration = self::userConfiguration($user);
		if ($configuration !== null && $configuration->hasParam('extensions')) {
			$extensions = $configuration->extensions;
			unset($extensions['ArticleNotes']);
			$configuration->extensions = $extensions;
			$configuration->save();
		}
		@unlink(DATA_PATH . '/users/' . $user . '/articlenotes-migration.lock');
	}

	/** A user's configuration (like `FreshRSS_UserConfiguration::getForUser()`, which FreshRSS 1.27 does not have). */
	public static function userConfiguration(string $user): ?FreshRSS_UserConfiguration {
		if (!FreshRSS_user_Controller::checkUsername($user)) {
			return null;
		}
		try {
			FreshRSS_UserConfiguration::register('user_' . $user, USERS_PATH . '/' . $user . '/config.php',
				FRESHRSS_PATH . '/config-user.default.php');
			return FreshRSS_UserConfiguration::get('user_' . $user);
		} catch (Minz_FileNotExistException) {
			return null;
		}
	}

	/**
	 * The users of this instance (like `FreshRSS_user_Controller::listUsers()`, which FreshRSS 1.27 does not have).
	 *
	 * @return list<string>
	 */
	public static function users(): array {
		$users = [];
		$names = scandir(DATA_PATH . '/users');
		foreach ($names === false ? [] : $names as $name) {
			if ($name[0] !== '.' && $name !== '_' && is_file(DATA_PATH . '/users/' . $name . '/config.php')) {
				$users[] = $name;
			}
		}
		return $users;
	}
}
