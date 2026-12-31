import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";

export interface AttachmentStorage {
  put(key: string, bytes: Buffer, type: string): Promise<void>;
  get(key: string, size: number): Promise<Buffer>;
  remove(key: string): Promise<void>;
}

export function openAttachmentStorage(env: NodeJS.ProcessEnv): AttachmentStorage | undefined {
  const bucket = env.BULKMAILER_ATTACHMENT_BUCKET;
  if (!bucket) return;
  if (
    bucket === env.BULKMAILER_IMAGE_BUCKET ||
    !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)
  ) {
    throw new Error("Invalid attachment bucket configuration");
  }
  const region = env.BULKMAILER_ATTACHMENT_AWS_REGION ?? "ap-southeast-2";
  const s3 = new S3Client({
    region,
    maxAttempts: 2,
    ...(env.BULKMAILER_ATTACHMENT_AWS_PROFILE
      ? { profile: env.BULKMAILER_ATTACHMENT_AWS_PROFILE }
      : {}),
  });
  return {
    async put(key, bytes, type) {
      await s3.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: bytes,
          ContentType: type,
          ServerSideEncryption: "AES256",
          IfNoneMatch: "*",
        }),
        { abortSignal: AbortSignal.timeout(15000) },
      );
    },
    async get(key, size) {
      const object = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }), {
        abortSignal: AbortSignal.timeout(15000),
      });
      if (!object.Body) throw new Error("Attachment content unavailable");
      const bytes = Buffer.alloc(size);
      let received = 0;
      for await (const chunk of object.Body.transformToWebStream()) {
        if (received + chunk.byteLength > size)
          throw new Error("Attachment is larger than its reservation");
        bytes.set(chunk, received);
        received += chunk.byteLength;
      }
      if (received !== size) throw new Error("Attachment size mismatch");
      return bytes;
    },
    async remove(key) {
      await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }), {
        abortSignal: AbortSignal.timeout(15000),
      });
    },
  };
}
