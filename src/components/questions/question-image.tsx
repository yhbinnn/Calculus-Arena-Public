import Image from "next/image";
import type { QuestionImage as ImageSource } from "@/features/question-bank/schema";

export function QuestionImage({
  image,
  className,
  eager = false,
}: {
  image: ImageSource;
  className?: string;
  eager?: boolean;
}) {
  return (
    <Image
      src={image.src}
      width={image.width}
      height={image.height}
      alt="Calculus question with printed answer choices"
      className={className}
      loading={eager ? "eager" : "lazy"}
      unoptimized
    />
  );
}
