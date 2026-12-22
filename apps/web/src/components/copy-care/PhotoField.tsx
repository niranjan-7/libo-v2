import React, { useEffect, useState } from 'react';
import { Camera } from 'lucide-react';
import { Button } from '../ui/Button';

const MAX_SIDE = 1280;
const MAX_BYTES = 550_000; // the API takes 600 KB

/** Redraws a photo smaller. That also drops what the camera wrote into it, such as where it was taken. */
export async function shrinkPhoto(file: Blob): Promise<Blob> {
  const picture = await createImageBitmap(file).catch(() => {
    throw new Error("That file isn't a photo this browser can read.");
  });
  for (let side = MAX_SIDE; side >= 320; side /= 2) {
    const scale = Math.min(1, side / Math.max(picture.width, picture.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(picture.width * scale));
    canvas.height = Math.max(1, Math.round(picture.height * scale));
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#fff'; // JPEG has no see-through parts
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(picture, 0, 0, canvas.width, canvas.height);
    const small = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.8));
    if (small && small.size <= MAX_BYTES) return small;
  }
  throw new Error("That photo couldn't be made small enough.");
}

/** One optional photo, shrunk before it leaves the device. */
export const PhotoField: React.FC<{ photo: Blob | null; onChange: (photo: Blob | null) => void }> = ({ photo, onChange }) => {
  const [error, setError] = useState('');
  const [preview, setPreview] = useState('');
  useEffect(() => {
    if (!photo) return setPreview('');
    const url = URL.createObjectURL(photo);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  const pick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // so the same file can be picked again
    if (!file) return;
    setError('');
    try {
      onChange(await shrinkPhoto(file));
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="photo-field">
      {preview && <img src={preview} alt="The photo to be saved" />}
      <label className="btn sm">
        <Camera size={14} aria-hidden="true" /> {photo ? 'Change photo' : 'Add a photo'}
        <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={pick} />
      </label>
      {photo && (
        <Button size="sm" variant="ghost" type="button" onClick={() => onChange(null)}>
          Remove
        </Button>
      )}
      {error && (
        <span role="alert" style={{ color: 'var(--danger-text)', fontSize: '12px' }}>
          {error}
        </span>
      )}
    </div>
  );
};
