-- Earlier requests included the saved prompt in the notice body. Keep each
-- notice and its cursor so running agents can still find the authorized brief.
WITH lines AS (
  SELECT id, substr(body,1,instr(body,'.')) AS meeting,
    substr(body,instr(body,char(10))+1) AS rest
  FROM agent_notices
  WHERE kind='meeting_prepare'
), headings AS (
  SELECT id, meeting, substr(rest,1,instr(rest,char(10))-1) AS attempt
  FROM lines
)
UPDATE agent_notices
SET body = (
  SELECT CASE WHEN meeting LIKE 'Prepare meeting meeting!_%.' ESCAPE '!'
        AND substr(meeting,17,length(meeting)-17) NOT GLOB '*[^0-9A-Za-z_-]*'
      THEN meeting || char(10) ||
        CASE WHEN attempt LIKE 'Preparation attempt: meetingprep!_%.' ESCAPE '!'
            AND substr(attempt,22,length(attempt)-22) NOT GLOB '*[^0-9A-Za-z_-]*'
          THEN attempt || char(10)
          ELSE char(10)
        END
      ELSE ''
    END || 'Open the assigned meeting with meeting_read to read the saved preparation prompt.'
  FROM headings WHERE headings.id=agent_notices.id
)
WHERE kind='meeting_prepare';
