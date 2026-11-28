import Image from "next/image";
import type { QuestionAsset } from "@/features/question-bank/schema";
import { MathText } from "./math-text";
export function QuestionAssets({ assets }: { assets?: QuestionAsset[] }) {
  return assets?.map((asset, i) =>
    asset.type === "graph" ? (
      <figure key={i} className="my-4">
        <Image
          src={asset.src}
          alt={asset.alt}
          width={1000}
          height={800}
          unoptimized
          className="mx-auto h-auto max-h-96 w-auto max-w-full object-contain"
        />
        <figcaption>{asset.alt}</figcaption>
      </figure>
    ) : (
      <div key={i} className="my-4 overflow-x-auto">
        <table className="w-full border-collapse text-left">
          <caption>
            <MathText text={asset.caption} />
          </caption>
          <thead>
            <tr>
              {asset.headers.map((h, j) => (
                <th scope="col" key={j} className="border p-2">
                  <MathText text={h} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {asset.rows.map((r, j) => (
              <tr key={j}>
                {r.map((c, k) => (
                  <td key={k} className="border p-2">
                    <MathText text={c} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    ),
  );
}
