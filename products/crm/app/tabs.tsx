export function Tabs<T extends string>({
  options,
  chosen,
  choose,
}: {
  options: readonly T[];
  chosen: string;
  choose: (option: T) => void;
}) {
  return (
    <div className="tabs">
      {options.map((option) => (
        <button
          type="button"
          key={option}
          className={option === chosen ? "on" : ""}
          onClick={() => choose(option)}
        >
          {option}
        </button>
      ))}
    </div>
  );
}
