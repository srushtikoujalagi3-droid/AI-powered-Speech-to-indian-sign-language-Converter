import { generateText } from 'ai';

async function main() {
  const { text } = await generateText({
    model: 'google/gemini-2.5-flash-lite',
    prompt: 'Invent a new holiday and describe its traditions.',
  });
  console.log(text);
}

main().catch((err) => {
  console.error('Error:', err.message);
  process.exit(1);
});
