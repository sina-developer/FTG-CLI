/** Package version, used in provenance files and `ftg --version`. A test keeps it in sync with package.json. */
export const FTG_VERSION = "0.17.0";

/**
 * Version of the serialized schema format (Model and Form files).
 * Bump only for a breaking change, together with a migration. Adding optional
 * keys or new widget names does not change it.
 */
export const SCHEMA_FORMAT = 1;

/** Name generated files import from. One constant so a rename is one edit. */
export const PACKAGE_NAME = "ftg";
