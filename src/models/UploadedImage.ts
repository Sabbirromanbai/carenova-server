import mongoose, { Schema } from "mongoose";

/** Fallback image storage when ImgBB is unreachable: profile photos are
 *  small (client compresses to <=512px), so keeping them in MongoDB and
 *  serving them from the API is fast and reliable. */
export interface IUploadedImage {
  data: Buffer;
  contentType: string;
  createdAt: Date;
}

const uploadedImageSchema = new Schema<IUploadedImage>({
  data: { type: Buffer, required: true },
  contentType: { type: String, required: true },
  createdAt: { type: Date, default: Date.now },
});

export const UploadedImage: mongoose.Model<IUploadedImage> =
  (mongoose.models.UploadedImage as mongoose.Model<IUploadedImage>) ||
  mongoose.model<IUploadedImage>("UploadedImage", uploadedImageSchema);
