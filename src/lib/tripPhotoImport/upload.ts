import { signUploadParams, uploadTarget } from "../mediaUpload";
import { logError } from "../observability";

const CLOUDINARY_FOLDER = "uudam-travel-trips";

export type CloudinarySignature = {
  signature: string;
  timestamp: number;
  cloudName: string;
  uploadOrigin: string;
  apiKey: string;
  folder: string;
};

export function getCloudinarySignature(): CloudinarySignature | null {
  const target = uploadTarget();
  if (!target) return null;
  const timestamp = Math.round(Date.now() / 1000);
  return {
    signature: signUploadParams({ folder: CLOUDINARY_FOLDER, timestamp }, target.apiSecret),
    timestamp,
    cloudName: target.cloudName,
    uploadOrigin: target.uploadOrigin,
    apiKey: target.apiKey,
    folder: CLOUDINARY_FOLDER,
  };
}

export async function uploadImageToCloudinary(
  buffer: Buffer,
  fileName: string,
  mimeType: string,
): Promise<string> {
  const sig = getCloudinarySignature();
  if (!sig) {
    throw new Error("Cloudinary тохиргоо дутуу байна");
  }

  const formData = new FormData();
  const blob = new Blob([new Uint8Array(buffer)], { type: mimeType });
  formData.append("file", blob, fileName);
  formData.append("api_key", sig.apiKey);
  formData.append("timestamp", String(sig.timestamp));
  formData.append("signature", sig.signature);
  formData.append("folder", sig.folder);

  const res = await fetch(
    `${sig.uploadOrigin}/v1_1/${sig.cloudName}/image/upload`,
    { method: "POST", body: formData },
  );

  const json = (await res.json()) as {
    secure_url?: string;
    error?: { message?: string };
  };
  if (!res.ok || !json.secure_url) {
    throw new Error(json.error?.message || "Cloudinary upload амжилтгүй");
  }
  return json.secure_url;
}

export async function uploadFileToCloudinary(
  buffer: Buffer,
  fileName: string,
  mimeType: string,
): Promise<string> {
  const sig = getCloudinarySignature();
  if (!sig) {
    throw new Error("Cloudinary тохиргоо дутуу байна");
  }

  const formData = new FormData();
  const blob = new Blob([new Uint8Array(buffer)], { type: mimeType });
  formData.append("file", blob, fileName);
  formData.append("api_key", sig.apiKey);
  formData.append("timestamp", String(sig.timestamp));
  formData.append("signature", sig.signature);
  formData.append("folder", sig.folder);

  const res = await fetch(
    `${sig.uploadOrigin}/v1_1/${sig.cloudName}/auto/upload`,
    { method: "POST", body: formData },
  );

  const json = (await res.json()) as {
    secure_url?: string;
    error?: { message?: string };
  };
  if (!res.ok || !json.secure_url) {
    throw new Error(json.error?.message || "Cloudinary upload амжилтгүй");
  }
  return json.secure_url;
}

export async function uploadImagesToCloudinary(
  images: Array<{ buffer: Buffer; fileName: string; mimeType: string }>,
): Promise<{ urls: string[]; failures: Array<{ fileName: string; error: string }> }> {
  const results: Array<{ url?: string; failure?: { fileName: string; error: string } }> = await Promise.all(
    images.map(async (image) => {
      try {
        const url = await uploadImageToCloudinary(
          image.buffer,
          image.fileName,
          image.mimeType,
        );
        return { url };
      } catch (err) {
        const message = err instanceof Error ? err.message : "upload failed";
        logError("trip_photo_import.cloudinary_failure", { fileName: image.fileName, error: message });
        return { failure: { fileName: image.fileName, error: message } };
      }
    }),
  );

  return {
    urls: results.map((result) => result.url).filter((url): url is string => Boolean(url)),
    failures: results
      .map((result) => result.failure)
      .filter((failure): failure is { fileName: string; error: string } => Boolean(failure)),
  };
}
