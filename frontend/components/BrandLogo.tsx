import Image from "next/image";
import Link from "next/link";

interface BrandLogoProps {
  size?: "sm" | "md" | "lg";
  preload?: boolean;
}

export default function BrandLogo({ size = "md", preload = true }: BrandLogoProps) {
  const heights = {
    sm: "h-6",
    md: "h-8",
    lg: "h-10",
  }[size];

  return (
    <Link href="/" className="group/brand inline-flex items-center select-none">
      <Image
        src="/nannex-horizontal.png"
        alt="nannex — Chat / Meet / Connect"
        width={280}
        height={70}
        className={`${heights} w-auto shrink-0 object-contain drop-shadow-sm motion-safe:transition-transform motion-safe:duration-300 motion-safe:group-hover/brand:scale-[1.02]`}
        preload={preload}
      />
    </Link>
  );
}

