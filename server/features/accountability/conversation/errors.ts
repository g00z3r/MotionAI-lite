export class ToolError extends Error { constructor(public code: string, message: string) { super(message); } }
