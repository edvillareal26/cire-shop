export function AccountPageHeader({ title, description }: { title: string; description?: string }) {
  return (
    <div>
      <h1 className="text-3xl sm:text-4xl md:text-5xl" data-aos="fade-up">
        {title}
      </h1>
      {description && (
        <p className="mt-1 text-sm leading-6 text-muted-foreground" data-aos="fade-up">
          {description}
        </p>
      )}
    </div>
  );
}
