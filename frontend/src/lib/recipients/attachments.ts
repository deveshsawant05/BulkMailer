export interface AttachmentOverview {
  maxEncodedBytes: number;
  files: {
    id: string;
    filename: string;
    relativePath: string | null;
    common: boolean;
    available: boolean;
    state: string;
    mimeType: string | null;
    sizeBytes: number;
    assignments: number;
  }[];
  rows: {
    id: string;
    included: boolean;
    ids: string[];
    suggestions: string[];
    unavailable: string[];
    issues: { name: string; status: string }[];
    count: number;
    storedBytes: number;
    encodedBodyBytes: number;
    tooLarge: boolean;
  }[];
}
