// Public presentation data only. Never add an answer or grading hint here.
type ImageQuestion = {
  id: string;
  order: number;
  imageSrc: string;
  width: number;
  height: number;
};
export type BattleQuestionData = ImageQuestion &
  (
    | {
        type: "multiple-choice";
        choices: readonly { id: string; label: string }[];
      }
    | { type: "numeric"; unit?: string }
  );
const choices = ["A", "B", "C", "D"].map((id) => ({
  id,
  label: `Option ${id}`,
}));
export const battleQuestions: readonly BattleQuestionData[] = [
  {
    id: "battle-q1",
    order: 1,
    imageSrc: "/battle/questions/q1.png",
    width: 900,
    height: 238,
    type: "multiple-choice",
    choices,
  },
  {
    id: "battle-q2",
    order: 2,
    imageSrc: "/battle/questions/q2.png",
    width: 900,
    height: 238,
    type: "multiple-choice",
    choices,
  },
  {
    id: "battle-q3",
    order: 3,
    imageSrc: "/battle/questions/q3.png",
    width: 900,
    height: 238,
    type: "multiple-choice",
    choices,
  },
  {
    id: "battle-q4",
    order: 4,
    imageSrc: "/battle/questions/q4.png",
    width: 900,
    height: 238,
    type: "multiple-choice",
    choices,
  },
  {
    id: "battle-q5",
    order: 5,
    imageSrc: "/battle/questions/q5.png",
    width: 900,
    height: 238,
    type: "multiple-choice",
    choices,
  },
];
