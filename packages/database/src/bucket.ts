/** Storage that speaks S3, such as Cloudflare R2, and the settings that name it. */

export interface Bucket {
  /** With the bucket: `https://<account>.r2.cloudflarestorage.com/<bucket>`. */
  url: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

/** Undefined keeps files in the database. The names are those that Agent Sites uses too. */
export function bucketFrom(env: Record<string, string | undefined>): Bucket | undefined {
  const { S3_BUCKET, S3_ENDPOINT, S3_REGION, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY } = env;
  if (!S3_BUCKET) return undefined;
  if (!S3_ENDPOINT || !AWS_ACCESS_KEY_ID || !AWS_SECRET_ACCESS_KEY)
    throw new Error("S3_BUCKET needs S3_ENDPOINT, AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY.");
  return {
    url: `${S3_ENDPOINT.replace(/\/$/, "")}/${S3_BUCKET}`,
    region: S3_REGION || "auto",
    accessKeyId: AWS_ACCESS_KEY_ID,
    secretAccessKey: AWS_SECRET_ACCESS_KEY,
  };
}
