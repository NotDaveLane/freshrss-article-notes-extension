<?php

declare(strict_types=1);

use PHPUnit\Framework\TestCase;

/**
 * The dev stack must not depend on a fixed host port, so concurrent stacks (FRESHRSS_PORT=0) never clash.
 */
final class DevEnvironmentTest extends TestCase {
	private static function compose(): string {
		$compose = file_get_contents(dirname(__DIR__, 2) . '/docker-compose.yml');
		self::assertIsString($compose);
		return $compose;
	}

	public function testFreshRssHostPortIsConfigurable(): void {
		self::assertStringContainsString('- "${FRESHRSS_PORT:-8080}:80"', self::compose());
	}

	public function testBaseUrlIsConfigurableForEphemeralPorts(): void {
		self::assertStringContainsString('--base-url ${FRESHRSS_BASE_URL:-http://localhost:${FRESHRSS_PORT:-8080}}', self::compose());
	}

	public function testToolingReachesFreshRssInsideTheComposeNetwork(): void {
		self::assertStringContainsString('BASE_URL: http://freshrss', self::compose());
	}

	public function testNoToolingAssumesTheDefaultHostPort(): void {
		$root = dirname(__DIR__, 2);
		$files = [];
		foreach (['/bin/*', '/tests/e2e/*.ts', '/tests/e2e/{specs,release,screenshots,support}/*.ts'] as $pattern) {
			$matches = glob($root . $pattern, GLOB_BRACE);
			self::assertIsArray($matches);
			$files = array_merge($files, $matches);
		}
		self::assertNotEmpty($files);
		foreach ($files as $file) {
			$content = file_get_contents($file);
			self::assertIsString($content);
			self::assertDoesNotMatchRegularExpression('/(localhost|127\.0\.0\.1):8080/', $content, $file);
		}
	}
}
