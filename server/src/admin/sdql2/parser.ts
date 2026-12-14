// SDQL_2_parser.dm: the recursive descent parser, and SDQL_2.dm's tokenizer. The grammar is as written:
//
//	query				:	select_query | delete_query | update_query | call_query | explain
//	explain				:	'EXPLAIN' query
//	select_query		:	'SELECT' object_selectors
//	delete_query		:	'DELETE' object_selectors
//	update_query		:	'UPDATE' object_selectors 'SET' assignments
//	call_query			:	'CALL' variable 'ON' object_selectors
//	object_selectors	:	select_item [('FROM' | 'IN') from_item] [modifier_list]
//	modifier_list		:	('WHERE' bool_expression | 'MAP' expression) [modifier_list]
//	variable			:	<variable name> | variable '.' variable | variable '[' <list index> ']' | '{' <ref as hex number> '}' | '(' expression ')' | call_function
//	value				:	variable | string | number | 'null' | object_type | array | selectors_array
import type { Player } from "../../net/player";
import { escapeHtml as e } from "../../engine/atom";
import { typeExists } from "../../engine/typetree";
import { DMList, SdqlPath } from "./dmlist";

/** SDQL2_VALID_OPTION_TYPES */
export const SDQL2_VALID_OPTION_TYPES = ["proccall", "select", "priority", "autogc", "sequential"];
/** SDQL2_VALID_OPTION_VALUES */
export const SDQL2_VALID_OPTION_VALUES = ["async", "blocking", "force_nulls", "skip_nulls", "high", "normal", "keep_alive", "true"];

const BOOLEAN_OPERATORS = ["and", "or", "&&", "||"];
const UNARY_OPERATORS = ["!", "-", "~"];
const BINARY_OPERATORS = ["+", "-", "/", "*", "&", "|", "^", "%"];
const COMPARITORS = ["=", "==", "!=", "<>", "<", "<=", ">", ">="];

/** text2num() on a whole token */
export function text2num(t: unknown): number | null {
  if (typeof t === "number") return t;
  if (typeof t !== "string" || !/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(t.trim())) return null;
  return Number(t);
}
/** hex2num() */
function hex2num(t: string): number | null {
  return /^[0-9a-f]+$/i.test(t) ? parseInt(t, 16) : null;
}
const lowertext = (t: unknown) => (typeof t === "string" ? t.toLowerCase() : t === null || t === undefined ? null : String(t).toLowerCase());
const copytext = (t: unknown, start: number, end: number) => (typeof t === "string" ? t.slice(start - 1, end - 1) : "");

/** /datum/SDQL_parser */
export class SdqlParser {
  queryType: string | null = null;
  error = false;
  query = new DMList();
  tree = new DMList();

  constructor(private readonly usr: Player | null) {}

  parseError(errorMessage: string): number {
    this.error = true;
    this.usr?.toChat(`<span class='warning'>SQDL2 Parsing Error: ${e(errorMessage)}</span>`);
    return this.query.len + 1;
  }

  parse(): DMList {
    this.tree = new DMList();
    this.queryOptions(1, this.tree);
    return this.error ? new DMList() : this.tree;
  }

  token(i: number): string | null {
    return i <= this.query.len ? (this.query.at(i) as string) : null;
  }

  tokenl(i: number): string | null {
    return lowertext(this.token(i));
  }

  queryOptions(i: number, node: DMList) {
    const options = new DMList();
    if (this.tokenl(i) === "using") i = this.optionAssignments(i + 1, node, options);
    this.queryRule(i, node);
    if (options.len) node.set("options", options);
  }

  /** option_assignment: query_option '=' define */
  optionAssignment(i: number, _node: DMList, assignmentList: DMList): number {
    const type = this.tokenl(i);
    if (!SDQL2_VALID_OPTION_TYPES.includes(type ?? "")) this.parseError(`Invalid option type: ${type}`);
    if (this.token(i + 1) !== "=") this.parseError(`Invalid option assignment symbol: ${this.token(i + 1)}`);
    const val = this.tokenl(i + 2);
    if (!SDQL2_VALID_OPTION_VALUES.includes(val ?? "")) this.parseError(`Invalid optoin value: ${val}`);
    assignmentList.set(type, val);
    return i + 3;
  }

  /** option_assignments: option_assignment, [',' option_assignments] */
  optionAssignments(i: number, node: DMList, store: DMList): number {
    i = this.optionAssignment(i, node, store);
    if (this.token(i) === ",") i = this.optionAssignments(i + 1, node, store);
    return i;
  }

  /** query: select_query | delete_query | update_query | call_query | explain */
  queryRule(i: number, node: DMList) {
    this.queryType = this.tokenl(i);
    switch (this.queryType) {
      case "select":
        this.selectQuery(i, node);
        break;
      case "delete":
        this.deleteQuery(i, node);
        break;
      case "update":
        this.updateQuery(i, node);
        break;
      case "call":
        this.callQuery(i, node);
        break;
      case "explain": {
        node.push("explain");
        const explain = new DMList();
        node.set("explain", explain);
        this.queryRule(i + 1, explain);
        break;
      }
    }
  }

  selectQuery(i: number, node: DMList): number {
    const select = new DMList();
    i = this.objectSelectors(i + 1, select);
    node.set("select", select);
    return i;
  }

  deleteQuery(i: number, node: DMList): number {
    const select = new DMList();
    i = this.objectSelectors(i + 1, select);
    node.set("delete", select);
    return i;
  }

  updateQuery(i: number, node: DMList): number {
    const select = new DMList();
    i = this.objectSelectors(i + 1, select);
    node.set("update", select);
    if (this.tokenl(i) !== "set") i = this.parseError("UPDATE has misplaced SET");
    const setAssignments = new DMList();
    i = this.assignments(i + 1, setAssignments);
    node.set("set", setAssignments);
    return i;
  }

  /** call_query: 'CALL' call_function ['ON' object_selectors] */
  callQuery(i: number, node: DMList): number {
    const func = new DMList();
    i = this.variable(i + 1, func);
    node.set("call", func);
    if (this.tokenl(i) !== "on") return this.parseError("You need to specify what to call ON.");
    const select = new DMList();
    i = this.objectSelectors(i + 1, select);
    node.set("on", select);
    return i;
  }

  /** object_selectors: select_item [('FROM' | 'IN') from_item] [modifier_list] */
  objectSelectors(i: number, node: DMList): number {
    i = this.selectItem(i, node);
    if (this.tokenl(i) === "from" || this.tokenl(i) === "in") {
      i++;
      const from = new DMList();
      i = this.fromItem(i, from);
      node.push(from);
    } else node.push(new DMList(["world"]));
    return this.modifierList(i, node);
  }

  /** modifier_list: ('WHERE' bool_expression | 'MAP' expression) [modifier_list] */
  modifierList(i: number, node: DMList): number {
    for (;;) {
      if (this.tokenl(i) === "where") {
        i++;
        node.push("where");
        const expr = new DMList();
        i = this.boolExpression(i, expr);
        node.push(expr);
      } else if (this.tokenl(i) === "map") {
        i++;
        node.push("map");
        const expr = new DMList();
        i = this.expression(i, expr);
        node.push(expr);
      } else return i;
    }
  }

  assignments(i: number, node: DMList): number {
    i = this.assignment(i, node);
    if (this.token(i) === ",") i = this.assignments(i + 1, node);
    return i;
  }

  /** select_item: '*' | object_type */
  selectItem(i: number, node: DMList): number {
    if (this.token(i) === "*") {
      node.push("*");
      i++;
    } else if (copytext(this.token(i), 1, 2) === "/") i = this.objectType(i, node);
    else i = this.parseError("Expected '*' or type path for select item");
    return i;
  }

  /** from_item: 'world' | expression */
  fromItem(i: number, node: DMList): number {
    if (this.token(i) === "world") {
      node.push("world");
      i++;
    } else i = this.expression(i, node);
    return i;
  }

  /** bool_expression: expression [bool_operator bool_expression] */
  boolExpression(i: number, node: DMList): number {
    const bool = new DMList();
    i = this.expression(i, bool);
    node.push(bool);
    if (BOOLEAN_OPERATORS.includes(this.tokenl(i) ?? "")) {
      i = this.boolOperator(i, node);
      i = this.boolExpression(i, node);
    }
    return i;
  }

  /** assignment: <variable name> '=' expression */
  assignment(i: number, node: DMList, assignmentList = new DMList()): number {
    assignmentList.push(this.token(i));
    if (this.token(i + 1) === ".") i = this.assignment(i + 2, node, assignmentList);
    else if (this.token(i + 1) === "=") {
      const expList = new DMList();
      node.set(assignmentList, expList);
      i = this.expression(i + 2, expList);
    } else this.parseError("Assignment expected, but no = found");
    return i;
  }

  /** variable */
  variable(i: number, node: DMList): number {
    const L = new DMList([this.token(i)]);
    node.push(L);
    if (this.token(i) === "{") {
      L.push(this.token(i + 1));
      i += 2;
      if (this.token(i) !== "}") this.parseError("Missing } at end of pointer.");
    } else if (this.token(i) === "(") {
      // not a proc but an expression
      const subExpression = new DMList();
      i = this.expression(i + 1, subExpression);
      if (this.token(i) !== ")") this.parseError("Missing ) at end of expression.");
      L.push(subExpression);
    }
    if (this.token(i + 1) === ".") {
      L.push(".");
      i = this.variable(i + 2, L);
    } else if (this.token(i + 1) === "(") {
      // OH BOY PROC
      const args = new DMList();
      i = this.callFunction(i, null, args);
      L.push(":");
      L.push(args);
    } else if (this.token(i + 1) === "[") {
      const expression = new DMList();
      i = this.expression(i + 2, expression);
      if (this.token(i) !== "]") this.parseError("Missing ] at the end of list access.");
      L.push("[");
      L.push(expression);
      i++;
    } else i++;
    return i;
  }

  /** object_type: <type path> */
  objectType(i: number, node: DMList): number {
    const tok = this.token(i);
    if (copytext(tok, 1, 2) !== "/") return this.parseError("Expected type, but it didn't begin with /");
    if (!tok || !typeExists(tok)) return this.parseError(`Nonexistant type path: ${tok}`);
    node.push(new SdqlPath(tok));
    return i + 1;
  }

  boolOperator(i: number, node: DMList): number {
    if (BOOLEAN_OPERATORS.includes(this.tokenl(i) ?? "")) node.push(this.token(i));
    else this.parseError(`Unknown comparitor ${this.token(i)}`);
    return i + 1;
  }

  /** string: ''' <some text> ''' | '"' <some text > '"' */
  string(i: number, node: DMList): number {
    const c = copytext(this.token(i), 1, 2);
    if (c === "'" || c === '"') node.push(this.token(i));
    else this.parseError(`Expected string but found '${this.token(i)}'`);
    return i + 1;
  }

  /** array: '[' expression_list ']', turned into "[", then the list of expressions with any assoc values */
  array(i: number, node: DMList): number {
    if (copytext(this.token(i), 1, 2) !== "[") {
      this.parseError(`Expected an array but found '${this.token(i)}'`);
      return i + 1;
    }
    node.push(this.token(i));
    const expressionList = new DMList();
    i++;
    if (this.token(i) !== "]") {
      let tempExpressionList: DMList | null = new DMList();
      let tok: string | null;
      do {
        tok = this.token(i);
        if (tok === "," || tok === ":") {
          if (tempExpressionList === null) {
            this.parseError("Found ',' or ':' without expression in an array.");
            return i + 1;
          }
          expressionList.push(tempExpressionList);
          tempExpressionList = null;
          if (tok === ":") {
            tempExpressionList = new DMList();
            i = this.expression(i + 1, tempExpressionList);
            expressionList.set(expressionList.at(expressionList.len), tempExpressionList);
            tempExpressionList = null;
            tok = this.token(i);
            if (tok !== ",") {
              if (tok === "]") break;
              this.parseError(`Expected ',' or ']' after array assoc value, but found '${this.token(i)}'`);
              return i;
            }
          }
          i++;
          continue;
        }
        tempExpressionList = new DMList();
        i = this.expression(i, tempExpressionList);
      } while (this.token(i) && this.token(i) !== "]");
      if (tempExpressionList) expressionList.push(tempExpressionList);
    }
    node.push(expressionList);
    return i + 1;
  }

  /** selectors_array: '@[' object_selectors ']' */
  selectorsArray(i: number, node: DMList): number {
    if (this.token(i) === "@[") {
      node.push(this.token(i++));
      if (this.token(i) !== "]") {
        const select = new DMList();
        i = this.objectSelectors(i, select);
        node.push(select);
        if (this.token(i) !== "]") this.parseError(`Expected ']' to close selector array, but found '${this.token(i)}'`);
      } else this.parseError("Selector array expected a selector, but found nothing");
    } else this.parseError(`Expected '@[' but found '${this.token(i)}'`);
    return i + 1;
  }

  /** call_function: <function name> ['(' [arguments] ')'] */
  callFunction(i: number, _node: DMList | null, args: DMList): number {
    if (this.tokenl(i)?.length) {
      if (this.tokenl(i) === "global" && this.token(i + 1) === ".") i += 2;
      i++;
      if (this.token(i) !== "(") this.parseError(`Expected ( but found '${this.token(i)}'`);
      else if (this.token(i + 1) !== ")") {
        let tempExpressionList = new DMList();
        do {
          i = this.expression(i + 1, tempExpressionList);
          if (this.token(i) === ",") {
            args.push(tempExpressionList);
            tempExpressionList = new DMList();
            continue;
          }
        } while (this.token(i) && this.token(i) !== ")");
        // the last parameter
        args.push(tempExpressionList);
      } else i++;
    } else this.parseError("Expected a function but found nothing");
    return i + 1;
  }

  /** expression: ( unary_expression | value ) [binary_operator expression] */
  expression(i: number, node: DMList): number {
    if (UNARY_OPERATORS.includes(this.token(i) ?? "")) i = this.unaryExpression(i, node);
    else i = this.value(i, node);
    if (BINARY_OPERATORS.includes(this.token(i) ?? "")) {
      i = this.binaryOperator(i, node);
      i = this.expression(i, node);
    } else if (COMPARITORS.includes(this.token(i) ?? "")) {
      i = this.binaryOperator(i, node);
      const rhs = new DMList();
      i = this.expression(i, rhs);
      node.push(rhs);
    }
    return i;
  }

  /** unary_expression: unary_operator ( unary_expression | value ) */
  unaryExpression(i: number, node: DMList): number {
    if (UNARY_OPERATORS.includes(this.token(i) ?? "")) {
      const unaryExp = new DMList();
      unaryExp.push(this.token(i));
      i++;
      if (UNARY_OPERATORS.includes(this.token(i) ?? "")) i = this.unaryExpression(i, unaryExp);
      else i = this.value(i, unaryExp);
      node.push(unaryExp);
    } else this.parseError(`Expected unary operator but found '${this.token(i)}'`);
    return i;
  }

  binaryOperator(i: number, node: DMList): number {
    if ([...BINARY_OPERATORS, ...COMPARITORS].includes(this.token(i) ?? "")) node.push(this.token(i));
    else this.parseError(`Unknown binary operator ${this.token(i)}`);
    return i + 1;
  }

  /** value: variable | string | number | 'null' | object_type | array | selectors_array */
  value(i: number, node: DMList): number {
    const tok = this.token(i);
    if (tok === "null") {
      node.push("null");
      i++;
    } else if (lowertext(copytext(tok, 1, 3)) === "0x" && hex2num(copytext(tok, 3, (tok?.length ?? 0) + 1)) !== null) {
      node.push(hex2num(copytext(tok, 3, (tok?.length ?? 0) + 1)));
      i++;
    } else if (text2num(tok) !== null) {
      node.push(text2num(tok));
      i++;
    } else if (copytext(tok, 1, 2) === "'" || copytext(tok, 1, 2) === '"') i = this.string(i, node);
    else if (copytext(tok, 1, 2) === "[") i = this.array(i, node);
    else if (copytext(tok, 1, 3) === "@[") i = this.selectorsArray(i, node);
    else if (copytext(tok, 1, 2) === "/") i = this.objectType(i, node);
    else i = this.variable(i, node);
    return i;
  }
}

const WHITESPACE = [" ", "\n", "\t"];
const SINGLE = ["(", ")", ",", "+", "-", ".", "[", "]", "{", "}", ";", ":"];
const MULTI: Record<string, string[]> = { "=": ["", "="], "<": ["", "=", ">"], ">": ["", "="], "!": ["", "="], "@": ["["] };

/** SDQL2_tokenize(): words, single and double character symbols, and quoted strings (doubled quotes escape them) */
export function sdql2Tokenize(usr: Player | null, queryText: string): string[] | null {
  let word = "";
  const queryList: string[] = [];
  const len = queryText.length;
  const syntaxError = (msg: string) => usr?.toChat(`<span class='red'>SDQL2: You have an error in your SDQL syntax, ${msg}. Please check your syntax, and try again.</span>`);
  for (let i = 0; i < len; i++) {
    let char = queryText[i];
    if (WHITESPACE.includes(char)) {
      if (word !== "") {
        queryList.push(word);
        word = "";
      }
    } else if (SINGLE.includes(char)) {
      if (word !== "") {
        queryList.push(word);
        word = "";
      }
      queryList.push(char);
    } else if (char in MULTI) {
      if (word !== "") {
        queryList.push(word);
        word = "";
      }
      // as written, "" is in each list, so a symbol at the very end pairs with nothing
      const char2 = queryText[i + 1] ?? "";
      if (MULTI[char].includes(char2)) {
        queryList.push(`${char}${char2}`);
        i++;
      } else queryList.push(char);
    } else if (char === "'" || char === '"') {
      const quote = char;
      if (word !== "") {
        syntaxError(`unexpected ${quote} in query: "<font color=gray>${e(queryText)}</font>" following "<font color=gray>${e(word)}</font>"`);
        return null;
      }
      word = quote;
      for (i++; i < len; i++) {
        char = queryText[i];
        if (char === quote) {
          // as written, a double quote is escaped by a following single quote
          if (queryText[i + 1] === "'") {
            word += quote;
            i++;
          } else break;
        } else word += char;
      }
      if (i >= len) {
        syntaxError(`unmatched ${quote} in query: "<font color=gray>${e(queryText)}</font>"`);
        return null;
      }
      queryList.push(`${word}${quote}`);
      word = "";
    } else word += char;
  }
  if (word !== "") queryList.push(word);
  return queryList;
}
