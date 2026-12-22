export type OutputFormat = "table" | "json" | "csv" | "ndjson" | "yaml";

export interface GlobalOptions {
  output?: OutputFormat;
  json?: boolean;
}

export interface PaginationOptions {
  limit?: number;
  page?: number;
}

export interface SortOptions {
  sort?: string;
  order?: "ASC" | "DESC";
}

export interface DolibarrConfig {
  baseUrl: string;
  apiKey: string;
}

/**
 * The config file as written to disk. The flat `baseUrl`/`apiKey` pair is the `default`
 * profile and is the whole file for anyone who never adds a second one.
 */
export interface StoredConfig extends Partial<DolibarrConfig> {
  activeProfile?: string;
  profiles?: Record<string, DolibarrConfig>;
}
