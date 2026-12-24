// Stands in for the AI service (OpenAI-compatible API) in the end-to-end tests: the answer
// depends only on the user's message.
import { createServer } from 'node:http';

const PORT = 8009;

function answer(prompt) {
  const question = prompt.split('</data>').at(-1);
  const category = Number(prompt.match(/^\W*(\d+): Personal$/m)?.[1]);
  if (question.includes('oil')) {
    return {
      reply: 'Good idea. Check the <b>oil filter</b> too.',
      facts: [{ text: 'Car: 118,400 km' }],
      suggestions: [
        {
          action: 'create_task',
          reason: 'It is usually replaced with the oil.',
          category_id: category,
          name: 'Buy an oil filter',
          due: '2030-05-04T18:00',
          priority: 'high',
        },
        {
          action: 'create_note',
          reason: 'To have it at hand.',
          category_id: category,
          name: 'Oil change checklist',
          text: 'Drain plug washer',
        },
      ],
    };
  }
  const task = prompt.match(/\[task (\d+)\]/);
  if (question.includes('finished') && task) {
    return {
      reply: 'Well done.',
      suggestions: [
        { action: 'complete_task', reason: 'You said it is done.', task_id: Number(task[1]) },
      ],
    };
  }
  return { reply: 'Hello!' };
}

function text(content) {
  return typeof content === 'string' ? content : content.map((part) => part.text ?? '').join('\n');
}

createServer(async (request, response) => {
  if (request.method === 'GET') return response.end('ok');
  let body = '';
  for await (const chunk of request) body += chunk;
  const user = JSON.parse(body).messages.filter(({ role }) => role === 'user');
  const prompt = text(user.at(-1).content);
  response.setHeader('Content-Type', 'application/json');
  if (prompt.split('</data>').at(-1).includes('fail')) {
    response.statusCode = 429;
    return response.end(JSON.stringify({ error: { message: 'Limit', type: 'error', code: null } }));
  }
  const call = { name: 'final_result', arguments: JSON.stringify(answer(prompt)) };
  const message = {
    role: 'assistant',
    content: null,
    tool_calls: [{ id: '1', type: 'function', function: call }],
  };
  response.end(
    JSON.stringify({
      id: '1',
      object: 'chat.completion',
      created: 1,
      model: 'fake',
      choices: [{ index: 0, finish_reason: 'tool_calls', message }],
      usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
    }),
  );
}).listen(PORT, '127.0.0.1');
